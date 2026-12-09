import { useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import type { Square } from "./types";
import { degC, pct } from "./format";
import { ArrowIcon } from "./icons";
import { CAR_SOURCE, CO2_SOURCE, areaText, carsText, co2PerYear, combine, cooling, optionName, pointsToHa, type IslandPlan, type Option } from "./impact";

interface Props {
  squares: Square[];
  plan: IslandPlan;
  /** Plain-English zone name (no grid code). */
  nameOf: (s: Square) => string;
  /** Close the modal, then select and frame this zone on the map. */
  onLocate: (id: string) => void;
  /** Undo this zone's plan. */
  onRemove: (id: string) => void;
  onClose: () => void;
}

interface Row {
  s: Square;
  name: string;
  options: Option[];
  heatBefore: number;
  heatAfter: number;
  greenBefore: number;
  greenAfter: number;
  /** Cooling, °C (positive = cooler). */
  cool: number;
  /** New green area, hectares. */
  greenHa: number;
  carbonT: number;
}

/** Every zone in the Island Plan, with its numbers at the 2 PM baseline (the data's own afternoon temperatures). */
function rowsOf(squares: Square[], plan: IslandPlan, nameOf: (s: Square) => string): Row[] {
  const byId = new Map(squares.map((s) => [s.id, s]));
  const rows: Row[] = [];
  for (const [id, options] of Object.entries(plan)) {
    const s = byId.get(id);
    if (!s || options.length === 0) continue;
    const c = combine(s, new Set(options));
    rows.push({
      s,
      name: nameOf(s),
      options: s.recs.map((r) => r.option).filter((o) => options.includes(o)),
      heatBefore: s.tmax,
      heatAfter: c.tmaxAfter,
      greenBefore: s.green,
      greenAfter: c.greenAfter,
      cool: Math.max(0, -c.air),
      greenHa: pointsToHa(s, Math.max(0, c.greenAfter - s.green)),
      carbonT: co2PerYear(s, c.canopyAdded),
    });
  }
  return rows.sort((a, b) => b.cool - a.cool || a.name.localeCompare(b.name));
}

/** Plain-text brief of the Island Plan, for the download. */
function briefText(rows: Row[], totals: { cool: number; greenHa: number; carbonT: number }): string {
  const lines = [
    "UrbanLens Island Plan Summary",
    `${rows.length} ${rows.length === 1 ? "zone" : "zones"} of 1 km² in Singapore`,
    "",
    `Zones planned: ${rows.length}`,
    `Average cooling: ${cooling(totals.cool)} on afternoon heat`,
    `Greenery added: ${areaText(totals.greenHa)}`,
    `Carbon captured: ${totals.carbonT.toFixed(0)} tonnes of CO₂ a year (${carsText(totals.carbonT).replace("Like taking", "like taking")})`,
    "",
    "Zones:",
    ...rows.map(
      (r, i) =>
        `${i + 1}. ${r.name}: ${r.options.map(optionName).join(", ")}. Afternoon heat ${degC(r.heatBefore)} to ${degC(r.heatAfter)}; green cover ${pct(r.greenBefore)} to ${pct(r.greenAfter)}.`,
    ),
    "",
    "Heat and cooling are estimates from UrbanLens's cooling model at the 2 PM baseline, not site surveys.",
    `${CO2_SOURCE} ${CAR_SOURCE}`,
  ];
  return lines.join("\n");
}

/**
 * Island Plan Summary: every zone with a confirmed AI Action Plan or ticked actions, an island-wide rollup, and per-zone
 * Locate and Remove. Download Brief saves a .txt; Print opens the browser's print view of just this summary.
 */
export function IslandPlanModal({ squares, plan, nameOf, onLocate, onRemove, onClose }: Props) {
  const rows = useMemo(() => rowsOf(squares, plan, nameOf), [squares, plan, nameOf]);
  const totals = useMemo(
    () => ({
      cool: rows.length ? rows.reduce((t, r) => t + r.cool, 0) / rows.length : 0,
      greenHa: rows.reduce((t, r) => t + r.greenHa, 0),
      carbonT: rows.reduce((t, r) => t + r.carbonT, 0),
    }),
    [rows],
  );
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  const download = () => {
    const blob = new Blob([briefText(rows, totals)], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "urbanlens-island-plan.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const fields = Math.round(totals.greenHa * 1.4);
  return createPortal(
    <div className="ip-backdrop" onClick={onClose}>
      <div className="ip-modal" role="dialog" aria-modal="true" aria-labelledby="ip-title" onClick={(e) => e.stopPropagation()}>
        <div className="ai-modal-head">
          <div>
            <div className="ai-modal-kicker">UrbanLens</div>
            <h2 id="ip-title">Island Plan Summary</h2>
            <p className="ip-sub">
              {rows.length === 0 ? "No zones yet" : `${rows.length} ${rows.length === 1 ? "zone" : "zones"} of 1 km² included`}
            </p>
          </div>
          <button ref={closeRef} className="close" onClick={onClose} aria-label="Close Island Plan Summary">
            ×
          </button>
        </div>

        {rows.length === 0 ? (
          <p className="ip-empty">
            No zones added yet. Select any hotspot on the map and click Create AI Action Plan to start building your Island
            Plan.
          </p>
        ) : (
          <>
            <div className="ip-metrics" style={{ gridTemplateColumns: `repeat(${1 + Number(totals.cool >= 0.005) + Number(totals.greenHa >= 0.5) + Number(totals.carbonT >= 0.5)}, minmax(0, 1fr))` }}>
              <div className="ip-metric">
                <span>Zones Planned</span>
                <b>{rows.length}</b>
                <small>1 km² zones</small>
              </div>
              {totals.cool >= 0.005 && (
              <div className="ip-metric">
                <span>Avg. Cooling Impact</span>
                <b>{cooling(totals.cool)}</b>
                <small>afternoon heat, per zone</small>
              </div>
              )}
              {totals.greenHa >= 0.5 && (
              <div className="ip-metric">
                <span>Total Greenery Added</span>
                <b>{totals.greenHa < 1 ? "Under 1 hectare" : `${Math.round(totals.greenHa).toLocaleString("en-SG")} hectares`}</b>
                <small>~{fields.toLocaleString("en-SG")} football field{fields === 1 ? "" : "s"}</small>
              </div>
              )}
              {totals.carbonT >= 0.5 && (
              <div className="ip-metric">
                <span>Yearly Carbon Captured</span>
                <b>{totals.carbonT.toFixed(0)} t CO₂</b>
                <small>{carsText(totals.carbonT).replace("Like taking ", "")}</small>
              </div>
              )}
            </div>

            <ul className="ip-rows">
              {rows.map((r) => (
                <li key={r.s.id} className="ip-row">
                  <div className="ip-row-main">
                    <b className="ip-name">{r.name}</b>
                    <span className="ip-actions-list">{r.options.map(optionName).join(" · ")}</span>
                    <span className="ip-ba">
                      Afternoon Heat <span className="ai-before">{degC(r.heatBefore)}</span> <ArrowIcon className="ip-arrow" /> <span className="sr-only">to</span> <b className={r.heatAfter <= 32 ? "ok" : ""}>{degC(r.heatAfter)}</b>
                      <span className="ip-dot" aria-hidden="true">·</span>
                      Green Cover <span className="ai-before">{pct(r.greenBefore)}</span> <ArrowIcon className="ip-arrow" /> <span className="sr-only">to</span> <b className={r.greenAfter >= 50 ? "ok" : ""}>{pct(r.greenAfter)}</b>
                    </span>
                  </div>
                  <div className="ip-row-btns">
                    <button className="ip-btn" onClick={() => onLocate(r.s.id)} aria-label={`Locate ${r.name} on the map`}>
                      Locate
                    </button>
                    <button className="ip-btn ghost" onClick={() => onRemove(r.s.id)} aria-label={`Remove ${r.name} from the Island Plan`}>
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <p className="muted tiny ip-note">Numbers at the 2 PM baseline. Estimates from our cooling model; carbon counts trees only.</p>
          </>
        )}

        <div className="ai-modal-actions ip-footer">
          {rows.length > 0 && (
            <>
              <button className="ai-cancel" onClick={() => window.print()}>
                Print
              </button>
              <button className="ai-cancel" onClick={download}>
                Download Brief
              </button>
            </>
          )}
          <button className="ai-confirm" onClick={onClose}>
            Continue Exploring
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
