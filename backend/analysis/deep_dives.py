"""Phase 9: deep dives on four flagged areas.

Run from backend/ (after models.recommend and pipeline.export_frontend):
    python -m analysis.deep_dives

Each deep dive is a focus square plus the 3 x 3 km block around it. Writes:
- docs/DEEP_DIVES.md: the write-up
- docs/images/deep_dive_<slug>.png: satellite photo and modelled tree canopy of the block
- frontend/public/data/deep_dives.json: the same figures for the app's Deep dives list
"""

import json

import geopandas as gpd
import matplotlib
import numpy as np
import pandas as pd
import rasterio
from rasterio.warp import transform_bounds
from rasterio.windows import from_bounds

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

from pipeline.config import BACKEND_DIR, PROCESSED_DIR, RAW_DIR, SVY21  # noqa: E402

ROOT = BACKEND_DIR.parent
DOC_PATH = ROOT / "docs" / "DEEP_DIVES.md"
IMG_DIR = ROOT / "docs" / "images"
APP_JSON = ROOT / "frontend" / "public" / "data" / "deep_dives.json"
COMPOSITE = RAW_DIR / "greenery_model" / "s2_composite_2024_2025.tif"
CANOPY = RAW_DIR / "greenery_model" / "greenery_prediction_2024_2025.tif"

DEEP_DIVES = [
    {
        "slug": "city_hall", "name": "City Hall (Downtown Core)", "focus": "E30-N30",
        "why": "Singapore's civic and business centre: offices, malls and two MRT interchanges in a dense, heavily paved core.",
    },
    {
        "slug": "tanjong_pagar", "name": "Tanjong Pagar", "focus": "E29-N28",
        "why": "A dense commercial district of towers and shophouses between the CBD and the old port, with little room at street level.",
    },
    {
        "slug": "jurong_west", "name": "Jurong West (Boon Lay)", "focus": "E13-N35",
        "why": "A western HDB town next to an industrial estate. The focus square holds Boon Lay MRT and Jurong Point; the block includes "
               "Singapore's hottest squares (E12-N34, E13-N34), which are industrial with few people.",
    },
    {
        "slug": "tampines", "name": "Tampines", "focus": "E40-N37",
        "why": "A large HDB town and regional centre in the east, around Tampines MRT and its malls.",
    },
]
OPTION_NAMES = {"street_trees": "Street trees", "open_ground_trees": "Trees on open ground", "rooftop_gardens": "Rooftop gardens"}


def load() -> gpd.GeoDataFrame:
    g = gpd.read_file(PROCESSED_DIR / "grid_features.geojson").to_crs(SVY21)
    s = pd.read_csv(PROCESSED_DIR / "grid_status.csv", keep_default_na=False, na_values=[""])
    cool = pd.read_csv(PROCESSED_DIR / "cooling_model.csv")
    canopy = pd.read_csv(PROCESSED_DIR / "greenery_model.csv")
    summ = pd.read_csv(PROCESSED_DIR / "recommendations_summary.csv")
    t = (
        g.drop(columns=["tmax_mean_c"])
        .merge(s, on="cell_id")
        .merge(cool[["cell_id", "trees_needed_for_32c_pct", "air_change_10pt_trees_c"]], on="cell_id")
        .merge(canopy[["cell_id", "tree_canopy_pct", "tree_canopy_change_pct"]], on="cell_id")
        .merge(summ, on="cell_id")
    )
    t["flagged"] = t["flagged"].astype(str).str.lower().eq("true")
    return t.set_index("cell_id", drop=False)


def block(t, focus):
    x, y = t.loc[focus, "svy21_x"], t.loc[focus, "svy21_y"]
    return t[(abs(t["svy21_x"] - x) <= 1000) & (abs(t["svy21_y"] - y) <= 1000)]


def recs_for(cell_id, recs):
    r = recs[(recs["cell_id"] == cell_id) & recs["useful"]].sort_values("rank")
    return [
        {"option": OPTION_NAMES[x.option], "greenery_added_pts": x.greenery_added_pts,
         "canopy_added_pts": x.canopy_added_pts, "air_change_c": x.air_change_c, "air_change_upper_c": x.air_change_upper_c}
        for x in r.itertuples()
    ]


def verdict(f) -> str:
    green_ok, temp_ok = f["greenery_after_pct"] >= 50, f["tmax_after_c"] <= 32
    if green_ok and temp_ok:
        return "Greening alone can meet both targets."
    if temp_ok:
        return "Greening can bring the daily high under 32°C, but not greenery to 50%."
    if green_ok:
        return "Greening can reach 50%, but the daily high stays above 32°C."
    if f["tmax_after_c"] - 32 < 0.1:
        return "Greening gets very close, but falls just short of both targets."
    return "Greening helps, but isn't enough to meet either target on its own."


def image(dd, t, b):
    """Satellite photo and modelled tree canopy for the 3 x 3 km block."""
    x0, y0 = b["svy21_x"].min(), b["svy21_y"].min()
    bounds_svy = (x0, y0, x0 + 3000, y0 + 3000)
    fig, axs = plt.subplots(1, 2, figsize=(10, 5.2))
    with rasterio.open(COMPOSITE) as src:
        bb = transform_bounds(SVY21, src.crs, *bounds_svy)
        w = from_bounds(*bb, transform=src.transform)
        names = {n: i for i, n in enumerate(src.descriptions, start=1)}
        rgb = np.dstack([src.read(names[n], window=w).astype("float32") for n in ("B04", "B03", "B02")])
        rgb = np.clip(rgb / 10000 / 0.22, 0, 1) ** (1 / 1.6)
    with rasterio.open(CANOPY) as src:
        bb = transform_bounds(SVY21, src.crs, *bounds_svy)
        canopy = src.read(2, window=from_bounds(*bb, transform=src.transform))
    extent = (0, 3, 0, 3)
    axs[0].imshow(rgb, extent=extent)
    axs[0].set_title("Satellite (Sentinel-2, 2024–25)", fontsize=10)
    im = axs[1].imshow(canopy * 100, extent=extent, cmap="Greens", vmin=0, vmax=100)
    axs[1].set_title("Tree canopy % per 10 m pixel (Phase 4 model)", fontsize=10)
    fig.colorbar(im, ax=axs[1], shrink=0.75)
    for ax in axs:
        for k in (1, 2):
            ax.axhline(k, color="white", lw=0.8)
            ax.axvline(k, color="white", lw=0.8)
        ax.add_patch(plt.Rectangle((1, 1), 1, 1, fill=False, ec="#d7191c", lw=2.2))
        for _, r in b.iterrows():
            cx, cy = (r["svy21_x"] - x0) / 1000 + 0.04, (r["svy21_y"] - y0) / 1000 + 0.06
            ax.text(cx, cy, f"{r['greenery_pct']:.0f}% · {r['tmax_est_c']:.1f}°", fontsize=7, color="white",
                    bbox=dict(facecolor="black", alpha=0.45, pad=1, lw=0))
        ax.set_xticks([])
        ax.set_yticks([])
    fig.suptitle(f"{dd['name']}: 3 × 3 km around {dd['focus']} (red). Labels: greenery % · est. daily high",
                 fontsize=10)
    fig.tight_layout(rect=(0, 0, 1, 0.93))
    path = IMG_DIR / f"deep_dive_{dd['slug']}.png"
    fig.savefig(path, dpi=90)
    plt.close(fig)
    return path.name


def main() -> None:
    t = load()
    recs = pd.read_csv(PROCESSED_DIR / "recommendations.csv")
    out = []
    for dd in DEEP_DIVES:
        f = t.loc[dd["focus"]]
        b = block(t, dd["focus"])
        need = f["trees_needed_for_32c_pct"]
        room = 100 - f["water_pct"] - f["greenery_pct"]
        out.append({
            **dd,
            "image": image(dd, t, b),
            "square": {
                "planning_area": f["planning_area"], "greenery_pct": round(f["greenery_pct"], 1),
                "tree_canopy_pct": round(f["tree_canopy_pct"], 1), "canopy_change_pts": round(f["tree_canopy_change_pct"], 1),
                "tmax_est_c": round(f["tmax_est_c"], 2), "surface_temp_c": round(f["surface_temp_median_c"], 1),
                "building_footprint_pct": round(f["building_footprint_pct"], 1),
                "foot_traffic_weekday": int(round(f["foot_traffic_weekday_daily"], -2)),
                "flag_reason": f["flag_reason"] or "meets both targets",
                "room_for_greenery_pts": round(room, 1),
                "trees_needed_for_32c_pts": None if pd.isna(need) else int(need),
            },
            "recommendations": recs_for(dd["focus"], recs),
            "all_options": {
                "air_change_c": round(f["all_air_change_c"], 2),
                "greenery_after_pct": round(f["greenery_after_pct"], 1),
                "tmax_after_c": round(f["tmax_after_c"], 2),
            },
            "verdict": verdict(f),
            "block": {
                "squares": len(b), "flagged": int(b["flagged"].sum()),
                "greenery_pct": round(b["greenery_pct"].mean(), 1), "tmax_est_c": round(b["tmax_est_c"].mean(), 2),
                "foot_traffic_weekday": int(round(b["foot_traffic_weekday_daily"].sum(), -3)),
                "all_options_air_change_c": round(b["all_air_change_c"].mean(), 2),
                "meet_both_after": int(((b["greenery_after_pct"] >= 50) & (b["tmax_after_c"] <= 32)).sum()),
                "areas": b["planning_area"].value_counts().to_dict(),
            },
        })
    APP_JSON.write_text(json.dumps(out, indent=1, ensure_ascii=False, default=float))
    DOC_PATH.write_text(report(out))
    for d in out:
        print(f"{d['name']}: {d['verdict']}")
    print(f"Wrote {DOC_PATH.relative_to(ROOT)}, {APP_JSON.relative_to(ROOT)}, {len(out)} images")


def _anchor(heading: str) -> str:
    """GitHub's heading anchor: lowercase, punctuation dropped, spaces to hyphens."""
    import re

    return re.sub(r"[^\w\- ]", "", heading.lower()).replace(" ", "-")


def _cool(r) -> str:
    if abs(r["air_change_c"]) < 0.01:
        return "under 0.01°C"
    return f"{r['air_change_c']}°C (to {r['air_change_upper_c']})"


def takeaways(dives) -> str:
    """Cross-cutting findings, computed from the four deep dives."""
    top = [d["recommendations"][0]["option"] for d in dives if d["recommendations"]]
    n_trees = sum(o == "Street trees" for o in top)
    centres = [d for d in dives if d["slug"] in ("city_hall", "tanjong_pagar")]
    after = [d["all_options"]["greenery_after_pct"] for d in centres]
    roof_pts = [next((r["greenery_added_pts"] for r in d["recommendations"] if r["option"] == "Rooftop gardens"), 0) for d in centres]
    met = [d["name"] for d in dives if d["all_options"]["greenery_after_pct"] >= 50 and d["all_options"]["tmax_after_c"] <= 32]
    jw = next(d for d in dives if d["slug"] == "jurong_west")
    lines = [
        f"- **Trees do the cooling.** Street trees are the top option in {n_trees} of {len(top)} focus squares. "
        f"Rooftop gardens add the most greenery % in the dense centre ({min(roof_pts):.0f}–{max(roof_pts):.0f} points) "
        "but almost no cooling at street level.",
        f"- **Dense centres can't reach 50% from the ground.** City Hall and Tanjong Pagar reach only {min(after):.0f}–{max(after):.0f}% "
        "greenery even with every option, because most of the land is roofs and roads. Meeting the target there would depend on "
        "vertical greenery, which satellite data can't measure.",
        f"- **Housing towns can.** {', '.join(met) or 'None of the four'} meets both targets with the listed options.",
        f"- **Greening isn't the only lever.** In Jurong West, all options cool the block by {abs(jw['block']['all_options_air_change_c'])}°C "
        f"on average, but none of its {jw['block']['squares']} squares reach both targets. Its hottest squares are industrial roofs; "
        "cool (reflective) roofs and shade structures would have to go alongside planting.",
    ]
    return "\n".join(lines)


def report(dives) -> str:
    rows = "\n".join(
        f"| [{d['name']}](#{_anchor(d['name'])}) | {d['focus']} | {d['square']['greenery_pct']}% | "
        f"{d['square']['tmax_est_c']}°C | {d['all_options']['greenery_after_pct']}% | {d['all_options']['tmax_after_c']}°C | {d['verdict']} |"
        for d in dives
    )
    parts = [f"""# Deep dives (Phase 9)

Generated by `backend/analysis/deep_dives.py`; rerun it rather than editing by hand.

Four flagged areas, each a **focus square** plus the **3 × 3 km block** around it. "After" means after every option the model can estimate (street trees, trees on open ground, rooftop gardens; see `backend/models/recommend.py` for the assumptions). Temperatures are the **estimated** mean daily maximum (Phase 5), not measurements. City Hall and Tanjong Pagar are 2 km apart, so their blocks share two squares.

| Area | Focus square | Greenery | Est. daily high | Greenery after | Daily high after | Verdict |
|---|---|---|---|---|---|---|
{rows}

## What the four show together

{takeaways(dives)}
"""]
    for d in dives:
        s, a, b = d["square"], d["all_options"], d["block"]
        need = s["trees_needed_for_32c_pts"]
        need_text = (
            "It's already at or under 32°C." if need == 0 else
            f"Reaching 32°C with trees alone would take about **{need} more points of tree canopy** "
            f"(from {s['tree_canopy_pct']}% to {s['tree_canopy_pct'] + need:.0f}%)." if need else
            f"Trees alone can't bring it to 32°C within the {s['room_for_greenery_pts']:.0f} points of land left."
        )
        rec_rows = "\n".join(
            f"| {i}. {r['option']} | +{r['greenery_added_pts']} | +{r['canopy_added_pts']} | {_cool(r)} |"
            for i, r in enumerate(d["recommendations"], start=1)
        )
        areas = ", ".join(f"{k} ({v})" for k, v in b["areas"].items())
        parts.append(f"""
## {d['name']}

{d['why']}

**Focus square {d['focus']}** ({s['planning_area']}): flagged for {s['flag_reason']}.

| | |
|---|---|
| Greenery | {s['greenery_pct']}% (tree canopy {s['tree_canopy_pct']}%, {s['canopy_change_pts']:+} points since 2018–19) |
| Estimated daily high | {s['tmax_est_c']}°C (surface {s['surface_temp_c']}°C) |
| Building cover | {s['building_footprint_pct']}% |
| Foot traffic | ~{s['foot_traffic_weekday']:,} bus and MRT taps per weekday |

**Options, ranked by cooling:**

| Option | Greenery (pts) | Tree canopy (pts) | Daily high |
|---|---|---|---|
{rec_rows}
| Green walls | not estimated | | |

**All options together:** {a['air_change_c']}°C. Greenery {s['greenery_pct']}% → {a['greenery_after_pct']}%, daily high {s['tmax_est_c']}°C → {a['tmax_after_c']}°C. {need_text}

**Verdict:** {d['verdict']}

**The 3 × 3 km block** ({areas}): {b['flagged']} of {b['squares']} squares flagged, average greenery {b['greenery_pct']}%, average daily high {b['tmax_est_c']}°C, ~{b['foot_traffic_weekday']:,} taps per weekday. All options would cool it by {abs(b['all_options_air_change_c'])}°C on average and bring {b['meet_both_after']} of {b['squares']} squares to both targets.

![{d['name']}](images/{d['image']})
""")
    return "".join(parts)


if __name__ == "__main__":
    main()
