import type { ReactNode } from "react";
import type { Square } from "./types";
import { STATUS_COLOURS } from "./colours";
import { busyWord, commuters, degC, pct, statusText } from "./format";
import { co2PerYear, cooling, footfallScale, optionName } from "./impact";

interface Props {
  a?: Square;
  b?: Square;
  /** Plain-English zone name (no grid code). */
  nameOf: (s: Square) => string;
  /** Every zone, to rank foot traffic against the island. */
  all: Square[];
  onClose: () => void;
}

interface Row {
  label: string;
  /** What to show for each zone. */
  a: ReactNode;
  b: ReactNode;
  /** Which side is better on this row (0 = left, 1 = right), if there's a clear winner. */
  better?: 0 | 1 | null;
}

/** Index of the better value; null on a tie. */
const winner = (a: number, b: number, higherIsBetter: boolean): 0 | 1 | null =>
  Math.abs(a - b) < 1e-9 ? null : (a > b) === higherIsBetter ? 0 : 1;

/** Two zones side by side, with the better value on each numeric row marked. */
export function CompareModal({ a, b, nameOf, all, onClose }: Props) {
  if (!a || !b) return null;
  const level = footfallScale(all);
  const rows: Row[] = [
    {
      label: "Status",
      a: statusText(a),
      b: statusText(b),
    },
    { label: "Green cover (goal 50%)", a: pct(a.green), b: pct(b.green), better: winner(a.green, b.green, true) },
    { label: "Afternoon heat (goal ≤32°C)", a: degC(a.tmax), b: degC(b.tmax), better: winner(a.tmax, b.tmax, false) },
    { label: "Tree shade", a: pct(a.canopy), b: pct(b.canopy), better: winner(a.canopy, b.canopy, true) },
    {
      label: "Daily foot traffic",
      a: `${busyWord(level(a).level)}${a.foot_traffic > 0 ? `, ${commuters(a.foot_traffic)}` : ""}`,
      b: `${busyWord(level(b).level)}${b.foot_traffic > 0 ? `, ${commuters(b.foot_traffic)}` : ""}`,
      better: null,
    },
    {
      label: "Best action",
      a: a.recs[0] ? `${optionName(a.recs[0].option)} (${cooling(a.recs[0].air)})` : "Little room to plant",
      b: b.recs[0] ? `${optionName(b.recs[0].option)} (${cooling(b.recs[0].air)})` : "Little room to plant",
    },
    {
      label: "Cooler with every action",
      a: a.recs.length ? `${cooling(Math.abs(a.rec_all_air))} → ${degC(a.rec_tmax_after)}` : "–",
      b: b.recs.length ? `${cooling(Math.abs(b.rec_all_air))} → ${degC(b.rec_tmax_after)}` : "–",
      better: a.recs.length || b.recs.length ? winner(Math.abs(a.rec_all_air), Math.abs(b.rec_all_air), true) : null,
    },
    {
      label: "Carbon captured today",
      a: `${co2PerYear(a, a.canopy).toFixed(0)} t a year`,
      b: `${co2PerYear(b, b.canopy).toFixed(0)} t a year`,
      better: winner(co2PerYear(a, a.canopy), co2PerYear(b, b.canopy), true),
    },
    {
      label: "Extra carbon with every action",
      a: carbonGain(a),
      b: carbonGain(b),
      better: winner(gainTonnes(a), gainTonnes(b), true),
    },
  ];
  const names = [nameOf(a), nameOf(b)];
  const squares = [a, b];

  return (
    <div className="compare-backdrop" onClick={onClose}>
      <div className="compare" role="dialog" aria-modal="true" aria-label={`Compare ${names[0]} and ${names[1]}`} onClick={(e) => e.stopPropagation()}>
        <div className="compare-head">
          <h2>Compare zones</h2>
          <button className="close" onClick={onClose} aria-label="Close comparison" autoFocus>
            ×
          </button>
        </div>
        <table className="compare-table">
          <thead>
            <tr>
              <th />
              {squares.map((s, i) => (
                <th key={s.id}>
                  <span className="status-dot" style={{ background: STATUS_COLOURS[s.reason] }} aria-hidden="true" />
                  {names[i]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                <td className={r.better === 0 ? "win" : ""}>{r.a}</td>
                <td className={r.better === 1 ? "win" : ""}>{r.b}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted tiny">
          Green marks the better value. Heat and cooling are estimates from our cooling model; carbon counts trees only
          (0.28 kg carbon per m² of canopy a year, Nowak et al. 2013).
        </p>
      </div>
    </div>
  );
}

/** Extra tonnes of CO₂ a year if every recommended action goes in. */
function gainTonnes(s: Square): number {
  return co2PerYear(s, s.recs.reduce((t, r) => t + r.canopy, 0));
}
const carbonGain = (s: Square) => (s.recs.length ? `+${gainTonnes(s).toFixed(0)} t a year` : "–");
