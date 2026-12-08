"""HDB block floor counts, located via Overture address points.

The NUS HDB 3D model (2019) is missing ~2,500 blocks, most of them completed
since then (e.g. Tengah, Punggol, Bidadari). HDB's own register has every
block's maximum floor level but only a block number and street, no location.
Each record is matched to an Overture Maps address point with the same block
number and street, which gives a location; the building under that point then
gets the HDB height.

Source: HDB Property Information, data.gov.sg dataset d_17f5382f26140b1fdae0ba2ef6239d2f.
"""

import json
import re

import geopandas as gpd
import numpy as np
import pandas as pd

from pipeline.config import RAW_DIR, SVY21
from pipeline.sources.datagov import download_dataset

DATASET_ID = "d_17f5382f26140b1fdae0ba2ef6239d2f"
RAW_PATH = RAW_DIR / "hdb" / "hdb_property_information.csv"

# HDB's street abbreviations -> the full words Overture / OneMap use.
ABBREVIATIONS = {
    "AVE": "AVENUE", "BT": "BUKIT", "CL": "CLOSE", "CRES": "CRESCENT", "CTRL": "CENTRAL",
    "DR": "DRIVE", "GDN": "GARDEN", "GDNS": "GARDENS", "HTS": "HEIGHTS", "IND": "INDUSTRIAL",
    "JLN": "JALAN", "KG": "KAMPONG", "LOR": "LORONG", "MKT": "MARKET", "NTH": "NORTH",
    "PK": "PARK", "PL": "PLACE", "RD": "ROAD", "SQ": "SQUARE", "ST": "STREET", "STH": "SOUTH",
    "TER": "TERRACE", "TG": "TANJONG", "UPP": "UPPER", "C'WEALTH": "COMMONWEALTH",
    "CTR": "CENTRE", "ST.": "SAINT",
}


def normalise_street(street: str) -> str:
    words = re.sub(r"\s+", " ", str(street).upper().strip()).split(" ")
    return " ".join(ABBREVIATIONS.get(w, w) for w in words)


def metres_per_floor(hdb3d_path) -> float:
    """Median height per floor in the NUS HDB 3D model, used to convert floors to metres."""
    model = json.loads(hdb3d_path.read_text())["CityObjects"].values()
    ratios = [
        o["attributes"]["height"] / float(o["attributes"]["hdb_max_floor_lvl"])
        for o in model
        if o["attributes"].get("height") and o["attributes"].get("hdb_max_floor_lvl")
    ]
    return float(np.median(ratios))


def load_hdb_points(addresses: pd.DataFrame) -> gpd.GeoDataFrame:
    """HDB blocks with max floor level, located at their Overture address point (SVY21)."""
    download_dataset(DATASET_ID, RAW_PATH)
    hdb = pd.read_csv(RAW_PATH, usecols=["blk_no", "street", "max_floor_lvl", "year_completed"])
    hdb["key"] = hdb["blk_no"].astype(str).str.upper().str.strip() + "|" + hdb["street"].map(normalise_street)

    addr = addresses.dropna(subset=["number", "street"]).copy()
    addr["key"] = addr["number"].astype(str).str.upper().str.strip() + "|" + addr["street"].map(normalise_street)
    addr = addr.drop_duplicates("key")

    matched = hdb.merge(addr[["key", "lon", "lat"]], on="key", how="inner")
    print(f"HDB register: {len(hdb):,} blocks, {len(matched):,} ({len(matched) / len(hdb):.0%}) located by address")
    return gpd.GeoDataFrame(
        matched[["max_floor_lvl", "year_completed"]],
        geometry=gpd.points_from_xy(matched["lon"], matched["lat"]),
        crs="EPSG:4326",
    ).to_crs(SVY21)
