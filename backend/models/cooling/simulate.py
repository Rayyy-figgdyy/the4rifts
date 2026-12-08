"""What-if simulation for one square, for the API (Phases 7-8).

    from models.cooling.simulate import Simulator
    sim = Simulator()
    sim.run("E30-N30", add_tree_canopy_pct=10)            # street trees
    sim.run("E30-N30", add_other_green_pct=15)            # rooftop gardens, lawns

Returns the predicted change in surface temperature and in air temperature
(mean daily maximum), plus the new estimated air temperature. Air change uses
AIR_PER_SURFACE (Singapore-calibrated), with the upper-end ratio as a range.
"""

from functools import cached_property

import lightgbm as lgb
import numpy as np

from models.cooling.data import feature_matrix, load_table
from models.cooling.train import AIR_PER_SURFACE, AIR_PER_SURFACE_UPPER, MODEL_PATH, OUT_CSV


class Simulator:
    @cached_property
    def booster(self) -> lgb.Booster:
        return lgb.Booster(model_file=str(MODEL_PATH))

    @cached_property
    def table(self):
        import pandas as pd

        t = load_table().set_index("cell_id", drop=False)
        est = pd.read_csv(OUT_CSV).set_index("cell_id")["air_tmax_est_c"]
        return t.join(est)

    def run(self, cell_id: str, add_tree_canopy_pct: float = 0.0, add_other_green_pct: float = 0.0) -> dict:
        row = self.table.loc[[cell_id]]
        canopy, other, water = (float(row[c].iloc[0]) for c in ("tree_canopy_pct", "other_green_pct", "water_pct"))
        room = max(100 - water - canopy - other, 0.0)
        trees = float(np.clip(add_tree_canopy_pct, 0, room))
        green = float(np.clip(add_other_green_pct, 0, room - trees))

        changed = row.copy()
        changed["tree_canopy_pct"] = canopy + trees
        changed["other_green_pct"] = other + green
        before, after = self.booster.predict(feature_matrix(row))[0], self.booster.predict(feature_matrix(changed))[0]
        surface = float(after - before)
        air_now = float(row["air_tmax_est_c"].iloc[0])
        return {
            "cell_id": cell_id,
            "added_tree_canopy_pct": round(trees, 1),
            "added_other_green_pct": round(green, 1),
            "surface_change_c": round(surface, 2),
            "air_change_c": round(AIR_PER_SURFACE * surface, 2),
            "air_change_range_c": [round(AIR_PER_SURFACE * surface, 2), round(AIR_PER_SURFACE_UPPER * surface, 2)],
            "air_tmax_now_c": round(air_now, 2),
            "air_tmax_after_c": round(air_now + AIR_PER_SURFACE * surface, 2),
            "greenery_pct_after": round(canopy + other + trees + green, 1),
        }
