import { TIMES, TIME_CAPTION, type TimeOfDay } from "./timeOfDay";

/** Top of the map: three-stop time-of-day pill and a one-line caption saying what the map and drawer now show. */
export function TimeToggle({ time, onTime }: { time: TimeOfDay; onTime: (t: TimeOfDay) => void }) {
  return (
    <div className="time-wrap">
      <div className="sim-pill time-toggle" role="radiogroup" aria-label="Time of day for map and drawer temperatures">
        {TIMES.map((t) => (
          <button key={t.id} role="radio" aria-checked={time === t.id} className={time === t.id ? "active" : ""} onClick={() => onTime(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <p className="time-caption" aria-live="polite">
        {TIME_CAPTION[time]}
      </p>
    </div>
  );
}
