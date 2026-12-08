"""Air temperature and relative humidity per grid square, from NEA weather stations.

Station readings (one per minute) are summarised per station, then spread to
each grid square by inverse-distance weighting (IDW) from the nearest
stations. With only ~20 stations, these values are smooth across the island;
use Landsat surface temperature for street-level detail.

Sources (data.gov.sg, NEA):
- Historical Air Temperature across Singapore (2023), d_370bbfc65de96ad93eaefa182135d1c0
- Historical Relative Humidity across Singapore (2024), d_7916c4c0cbe0dfaadaeac4b56d732a2a
2023 is the latest full year of temperature published as of Dec 2026, and
includes the 37°C record day. 2024 is the latest published humidity year.
"""

import numpy as np
import pandas as pd
from pyproj import Transformer

from pipeline.cells import load_grid
from pipeline.config import RAW_DIR, SVY21
from pipeline.sources.datagov import download_dataset

TEMP_DATASET = ("d_370bbfc65de96ad93eaefa182135d1c0", RAW_DIR / "weather" / "air_temperature_2023.csv")
RH_DATASET = ("d_7916c4c0cbe0dfaadaeac4b56d732a2a", RAW_DIR / "weather" / "relative_humidity_2024.csv")

TARGET_MAX_C = 32.0
# A station-day counts only if it has at least this many minute readings
# between 09:00 and 19:00 (out of 600), so a gap can't hide the day's peak.
MIN_DAYTIME_READINGS = 450
# Stations with fewer valid days are left out of the interpolation: a station
# with only a few weeks of data (e.g. S102 Semakau, 44 days in 2023) would
# reflect those weeks' weather, not the year's.
MIN_STATION_DAYS = 100
IDW_POWER = 2
IDW_NEIGHBOURS = 4

USECOLS = ["timestamp", "station_id", "location_longitude", "location_latitude", "reading_value"]


def _read_minutes(path) -> pd.DataFrame:
    chunks = []
    for chunk in pd.read_csv(path, usecols=USECOLS, chunksize=2_000_000):
        ts = pd.to_datetime(chunk["timestamp"].str.slice(0, 19))
        chunk = chunk.assign(date=ts.dt.date, hour=ts.dt.hour).drop(columns="timestamp")
        chunks.append(chunk)
    return pd.concat(chunks, ignore_index=True)


def _stations(df: pd.DataFrame) -> pd.DataFrame:
    """One location per station (the most recent one, in case a station moved)."""
    return df.groupby("station_id")[["location_longitude", "location_latitude"]].last()


def temperature_by_station() -> pd.DataFrame:
    path = download_dataset(*TEMP_DATASET)
    df = _read_minutes(path)
    day = df[(df["hour"] >= 9) & (df["hour"] < 19)]
    coverage = day.groupby(["station_id", "date"]).size()
    good = coverage[coverage >= MIN_DAYTIME_READINGS].index
    daily_max = df.groupby(["station_id", "date"])["reading_value"].max()
    daily_max = daily_max[daily_max.index.isin(good)]

    stats = daily_max.groupby("station_id").agg(
        tmax_mean_c="mean",
        tmax_p90_c=lambda s: s.quantile(0.9),
        tmax_record_c="max",
        tmax_days_over_target_pct=lambda s: (s > TARGET_MAX_C).mean() * 100,
        tmax_days=("size"),
    )
    return _stations(df).join(stats, how="inner")


def humidity_by_station() -> pd.DataFrame:
    path = download_dataset(*RH_DATASET)
    df = _read_minutes(path)
    afternoon = df[(df["hour"] >= 12) & (df["hour"] < 16)]
    stats = pd.DataFrame(
        {
            "rh_mean_pct": df.groupby("station_id")["reading_value"].mean(),
            "rh_afternoon_mean_pct": afternoon.groupby("station_id")["reading_value"].mean(),
        }
    )
    return _stations(df).join(stats, how="inner")


def idw_to_cells(stations: pd.DataFrame, columns: list[str], cells_xy: np.ndarray) -> pd.DataFrame:
    """Inverse-distance-weighted average of station values at each cell centre."""
    to_svy = Transformer.from_crs("EPSG:4326", SVY21, always_xy=True)
    sx, sy = to_svy.transform(stations["location_longitude"].values, stations["location_latitude"].values)
    station_xy = np.column_stack([sx, sy])

    dist = np.linalg.norm(cells_xy[:, None, :] - station_xy[None, :, :], axis=2)
    dist = np.maximum(dist, 1.0)
    k = min(IDW_NEIGHBOURS, len(stations))
    nearest = np.argsort(dist, axis=1)[:, :k]
    d = np.take_along_axis(dist, nearest, axis=1)
    w = 1 / d**IDW_POWER
    w /= w.sum(axis=1, keepdims=True)

    out = {}
    for col in columns:
        vals = stations[col].values[nearest]
        out[col] = (w * vals).sum(axis=1)
    out["nearest_station_km"] = d[:, 0] / 1000
    return pd.DataFrame(out)


def weather_by_cell() -> tuple[pd.DataFrame, pd.DataFrame]:
    """Return (per-cell values, per-station values). Station table is kept for the map."""
    grid = load_grid()
    centres = grid.geometry.centroid
    cells_xy = np.column_stack([centres.x, centres.y])

    temp = temperature_by_station()
    rh = humidity_by_station()
    temp_cols = ["tmax_mean_c", "tmax_p90_c", "tmax_days_over_target_pct"]
    temp["used_for_interpolation"] = temp["tmax_days"] >= MIN_STATION_DAYS
    t = idw_to_cells(temp[temp["used_for_interpolation"]], temp_cols, cells_xy).rename(columns={"nearest_station_km": "temp_station_km"})
    h = idw_to_cells(rh, ["rh_mean_pct", "rh_afternoon_mean_pct"], cells_xy).drop(columns="nearest_station_km")

    per_cell = pd.concat([t, h], axis=1).round(2)
    per_cell.insert(0, "cell_id", grid["cell_id"].values)

    stations = temp.join(rh[["rh_mean_pct", "rh_afternoon_mean_pct"]], how="outer").round(2)
    print(
        f"Weather: {temp['used_for_interpolation'].sum()} of {len(temp)} temperature stations used, "
        f"{len(rh)} humidity stations"
    )
    return per_cell, stations.reset_index()
