"""Foot traffic and road congestion per grid square, from LTA DataMall.

Foot traffic is a stand-in: no public pedestrian counts exist, so we use
public-transport tap-ins plus tap-outs at the bus stops and train stations
inside each square. Each journey leg counts at both ends.

Vehicle traffic comes from the traffic speed bands: how fast traffic moves on
expressways and arterial roads, from one live snapshot. This measures
congestion, not the number of vehicles; road length by type (from Overture)
is the other vehicle-traffic column.

Endpoints (LTA DataMall API User Guide v6.11, 30 Oct 2026):
- BusStops: bus stop codes and coordinates, paged 500 at a time.
- PV/Bus, PV/Train: link to a zipped CSV of monthly tap-in/tap-out totals per
  stop and hour, split into weekdays and weekends/holidays. Latest month by default.
- GTFSScheduleTrain: GTFS feed; stops.txt gives each station code a location,
  including Thomson-East Coast Line stations missing from older code lists.
- v4/TrafficSpeedBands: speed band 1-8 per road link (straight start-end line).
  The snapshot is taken when the source is computed; its time is kept in
  `traffic_snapshot`, and the raw links in data/raw/lta/speed_bands.parquet.

Requires the LTA_ACCOUNT_KEY environment variable. The key is never printed or saved.
"""

import io
import os
import time
import zipfile
from datetime import datetime
from zoneinfo import ZoneInfo

import geopandas as gpd
import holidays
import numpy as np
import pandas as pd
import requests
import shapely

from pipeline.cells import load_grid, load_land_cells
from pipeline.config import RAW_DIR, SVY21, WGS84

BASE_URL = "https://datamall2.mytransport.sg/ltaodataservice/"
KEY_ENV = "LTA_ACCOUNT_KEY"
PAGE_SIZE = 500
LTA_DIR = RAW_DIR / "lta"

# Speed bands 1-3 mean traffic moving under 30 km/h.
CONGESTED_MAX_BAND = 3
# Speed columns use expressways (1), major arterial (2) and arterial roads (3) only.
# Minor and small roads (4, 5) are slow because of their speed limits, not traffic:
# 81% of small-road length sits in bands 1-3 at any hour, so including them would
# measure how many side streets a square has rather than congestion.
MAIN_ROAD_CATEGORIES = (1, 2, 3)


def has_key() -> bool:
    return bool(os.environ.get(KEY_ENV))


def _get(endpoint: str, params: dict | None = None) -> dict:
    headers = {"AccountKey": os.environ[KEY_ENV], "accept": "application/json"}
    for attempt in range(4):
        resp = requests.get(BASE_URL + endpoint, headers=headers, params=params, timeout=60)
        if resp.status_code in (429, 500, 502, 503, 504) and attempt < 3:
            time.sleep(2**attempt)
            continue
        resp.raise_for_status()
        return resp.json()
    raise RuntimeError(f"LTA DataMall {endpoint} failed after retries")


def _get_all(endpoint: str) -> pd.DataFrame:
    """All records of a paged endpoint (500 per page, stepped with $skip)."""
    rows = []
    while True:
        page = _get(endpoint, {"$skip": len(rows)})["value"]
        rows.extend(page)
        if len(page) < PAGE_SIZE:
            return pd.DataFrame(rows)


def _download_link(endpoint: str, dest, params: dict | None = None, refresh: bool = False):
    """Endpoints that return a short-lived download link: fetch the file behind it."""
    if dest.exists() and not refresh:
        return dest
    value = _get(endpoint, params)["value"]
    item = value[0] if isinstance(value, list) else value
    link = item.get("Link") or item.get("link")
    resp = requests.get(link, timeout=600)
    resp.raise_for_status()
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(resp.content)
    return dest


def _day_counts(year_month: str) -> tuple[int, int]:
    """Number of (weekdays, weekend days + public holidays) in a YYYY-MM month, as LTA splits them."""
    month = pd.Period(year_month, freq="M")
    days = pd.date_range(month.start_time, month.end_time, freq="D")
    sg_holidays = holidays.Singapore(years=month.year)
    weekday = sum(1 for d in days if d.weekday() < 5 and d.date() not in sg_holidays)
    return weekday, len(days) - weekday


def _passenger_volume(kind: str, refresh: bool) -> tuple[pd.DataFrame, str]:
    """Latest month of passenger volume for 'Bus' or 'Train'. Returns (rows, YYYY-MM)."""
    path = _download_link(f"PV/{kind}", LTA_DIR / f"pv_{kind.lower()}.zip", refresh=refresh)
    pv = pd.read_csv(path, dtype={"PT_CODE": str})
    pv["volume"] = pv["TOTAL_TAP_IN_VOLUME"] + pv["TOTAL_TAP_OUT_VOLUME"]
    months = pv["YEAR_MONTH"].unique()
    if len(months) != 1:
        raise ValueError(f"Expected one month in PV/{kind}, got {months}")
    return pv, months[0]


def _bus_stops(refresh: bool) -> gpd.GeoDataFrame:
    path = LTA_DIR / "bus_stops.parquet"
    if refresh or not path.exists():
        LTA_DIR.mkdir(parents=True, exist_ok=True)
        _get_all("BusStops").to_parquet(path)
    stops = pd.read_parquet(path)
    stops = stops[(stops["Latitude"] != 0) & (stops["Longitude"] != 0)]
    return gpd.GeoDataFrame(
        stops[["BusStopCode"]].rename(columns={"BusStopCode": "code"}),
        geometry=gpd.points_from_xy(stops["Longitude"], stops["Latitude"]),
        crs=WGS84,
    ).to_crs(SVY21)


def _train_stations(codes: pd.Series, refresh: bool) -> gpd.GeoDataFrame:
    """A point for each passenger-volume station code, e.g. 'NS1' or 'EW14/NS26'.

    Interchange codes join several line codes; their GTFS locations are averaged
    (the parts are at most ~160 m apart).
    """
    path = _download_link("GTFSScheduleTrain", LTA_DIR / "gtfs_train.zip", refresh=refresh)
    stops = pd.read_csv(zipfile.ZipFile(path).open("stops.txt"))
    # location_type 0 = platform, 1 = station; 2 = entrance/exit, left out.
    stops = stops[stops["location_type"].isin([0, 1])]
    pts = gpd.GeoDataFrame(
        stops[["stop_code"]],
        geometry=gpd.points_from_xy(stops["stop_lon"], stops["stop_lat"]),
        crs=WGS84,
    ).to_crs(SVY21)
    xy = pd.DataFrame({"code": pts["stop_code"], "x": pts.geometry.x, "y": pts.geometry.y}).groupby("code").mean()

    rows = []
    for code in codes:
        parts = [p.strip() for p in code.split("/") if p.strip() in xy.index]
        if parts:
            x, y = xy.loc[parts].mean()
            rows.append({"code": code, "geometry": shapely.Point(x, y)})
    found = gpd.GeoDataFrame(rows, geometry="geometry", crs=SVY21)
    missing = set(codes) - set(found["code"])
    if missing:
        print(f"Train: no location for {len(missing)} station codes: {sorted(missing)}")
    return found


def _pax_by_cell(
    pv: pd.DataFrame, points: gpd.GeoDataFrame, grid: gpd.GeoDataFrame, prefix: str, year_month: str
) -> tuple[pd.DataFrame, pd.Series, pd.Series]:
    """Average daily and peak-hour tap-ins + tap-outs at the stops inside each square.

    Returns (per-square table, stops per square, average weekday volume per square and hour).
    """
    n_weekday, n_weekend = _day_counts(year_month)
    located = gpd.sjoin(points, grid[["cell_id", "geometry"]], how="left", predicate="within")
    code_to_cell = located.drop_duplicates("code").set_index("code")["cell_id"]

    pv = pv.assign(cell_id=pv["PT_CODE"].map(code_to_cell))
    total = pv["volume"].sum()
    unplaced = pv.loc[pv["cell_id"].isna(), "volume"].sum()
    pv = pv.dropna(subset=["cell_id"])

    weekday = pv[pv["DAY_TYPE"] == "WEEKDAY"]
    weekend = pv[pv["DAY_TYPE"] != "WEEKDAY"]
    hourly = weekday.dropna(subset=["TIME_PER_HOUR"]).groupby(["cell_id", "TIME_PER_HOUR"])["volume"].sum()

    out = pd.DataFrame(
        {
            f"{prefix}_weekday_daily": weekday.groupby("cell_id")["volume"].sum() / n_weekday,
            f"{prefix}_weekend_daily": weekend.groupby("cell_id")["volume"].sum() / n_weekend,
            f"{prefix}_peak_hour": hourly.groupby("cell_id").max() / n_weekday,
        }
    )
    counts = located.dropna(subset=["cell_id"]).groupby("cell_id")["code"].nunique()
    print(
        f"{prefix}: {year_month}, {pv['PT_CODE'].nunique():,} stops placed in {len(out)} squares, "
        f"{unplaced / total:.1%} of volume outside the grid ({n_weekday} weekdays, {n_weekend} weekend/holiday days)"
    )
    return out, counts, hourly / n_weekday


def _speed_bands(cells: gpd.GeoDataFrame) -> pd.DataFrame:
    """Road-length-weighted speed band on expressways and arterial roads per square, from one live snapshot."""
    taken_at = datetime.now(ZoneInfo("Asia/Singapore"))
    bands = _get_all("v4/TrafficSpeedBands")
    LTA_DIR.mkdir(parents=True, exist_ok=True)
    bands.assign(snapshot=taken_at.isoformat(timespec="minutes")).to_parquet(LTA_DIR / "speed_bands.parquet")

    coords = bands[["StartLon", "StartLat", "EndLon", "EndLat"]].astype(float).to_numpy()
    lines = shapely.linestrings(coords.reshape(-1, 2, 2))
    segs = gpd.GeoDataFrame(
        {"band": bands["SpeedBand"].astype(int), "category": bands["RoadCategory"].astype(int)},
        geometry=lines,
        crs=WGS84,
    ).to_crs(SVY21)
    segs = segs[(segs.geometry.length > 0) & segs["category"].isin(MAIN_ROAD_CATEGORIES)]

    pieces = gpd.overlay(segs, cells, how="intersection", keep_geom_type=True)
    pieces["km"] = pieces.geometry.length / 1000
    pieces["band_km"] = pieces["band"] * pieces["km"]
    pieces["congested_km"] = pieces["km"] * (pieces["band"] <= CONGESTED_MAX_BAND)
    g = pieces.groupby("cell_id")
    out = pd.DataFrame(
        {
            "traffic_speed_band_mean": g["band_km"].sum() / g["km"].sum(),
            "traffic_congested_share": g["congested_km"].sum() / g["km"].sum(),
            "traffic_speed_road_km": g["km"].sum(),
        }
    )
    out["traffic_snapshot"] = taken_at.strftime("%Y-%m-%d %H:%M")
    print(f"Speed bands: {len(segs):,} expressway/arterial links, snapshot {taken_at:%a %d %b %Y %H:%M} SGT")
    return out


def lta_by_cell(refresh: bool = False) -> pd.DataFrame:
    grid = load_grid()
    cells = load_land_cells()
    cells = cells[~cells.geometry.is_empty]
    out = pd.DataFrame(index=pd.Index(grid["cell_id"], name="cell_id"))

    bus_pv, bus_month = _passenger_volume("Bus", refresh)
    bus, bus_stops, bus_hourly = _pax_by_cell(bus_pv, _bus_stops(refresh), grid, "bus_pax", bus_month)
    train_pv, train_month = _passenger_volume("Train", refresh)
    stations = _train_stations(pd.Series(train_pv["PT_CODE"].unique()), refresh)
    train, train_stations, train_hourly = _pax_by_cell(train_pv, stations, grid, "train_pax", train_month)

    out = out.join(bus).join(train)
    out["bus_stop_count"] = bus_stops
    out["train_station_count"] = train_stations
    count_cols = [c for c in out.columns if c.startswith(("bus_", "train_"))]
    out[count_cols] = out[count_cols].fillna(0)

    out["foot_traffic_weekday_daily"] = out["bus_pax_weekday_daily"] + out["train_pax_weekday_daily"]
    # Busiest weekday hour for bus and train combined (their peaks can fall in different hours).
    combined = bus_hourly.add(train_hourly, fill_value=0)
    out["foot_traffic_peak_hour"] = combined.groupby("cell_id").max()
    out["foot_traffic_peak_hour"] = out["foot_traffic_peak_hour"].fillna(0)
    out["pax_month"] = bus_month if bus_month == train_month else f"bus {bus_month}, train {train_month}"

    speed = _speed_bands(cells)
    snapshot = speed.pop("traffic_snapshot").iloc[0]
    out = out.join(speed)
    out["traffic_speed_road_km"] = out["traffic_speed_road_km"].fillna(0)
    out["traffic_snapshot"] = snapshot
    out = out.reset_index()
    for col in ("bus_stop_count", "train_station_count"):
        out[col] = out[col].astype(int)
    return out.round(3)
