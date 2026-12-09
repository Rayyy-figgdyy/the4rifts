import { PEAK_HOUR, hourLabel, hourNote, hourShort, type TimeOfDay } from "./timeOfDay";

/** Quick-jump ticks under the slider. */
const TICKS = [8, PEAK_HOUR, 20];

interface Props {
  /** The hour shown: the current Singapore hour in Live mode, otherwise the hour picked. */
  hour: TimeOfDay;
  /** Live mode follows the clock; otherwise the user has picked an hour (Simulated Time). */
  live: boolean;
  /** Pick an hour (switches to Simulated Time). */
  onHour: (h: TimeOfDay) => void;
  /** Back to Live mode. */
  onLive: () => void;
}

/**
 * Top of the map: a Live button, an hourly slider (12 AM to 11 PM) with quick-jump ticks at 8 AM, 2 PM and 8 PM, and,
 * while a custom hour is picked, a badge that returns to Live when clicked. A one-line status pill sits underneath.
 */
export function TimeControl({ hour, live, onHour, onLive }: Props) {
  const pct = (h: number) => `${(h / 23) * 100}%`;
  return (
    <div className="time-wrap">
      <div className="sim-pill time-control" role="group" aria-label="Time of day for map and drawer temperatures">
        <button className={`live-btn${live ? " active" : ""}`} aria-pressed={live} onClick={onLive} title="Follow the current hour in Singapore">
          <span className="live-dot-sm" aria-hidden="true" />
          Live
        </button>
        <div className="hour-slider">
          <input
            type="range"
            min={0}
            max={23}
            step={1}
            value={hour}
            onChange={(e) => onHour(Number(e.target.value))}
            aria-label="Hour of the day"
            aria-valuetext={hourLabel(hour)}
          />
          <div className="hour-ticks">
            {TICKS.map((h) => (
              <button key={h} style={{ left: pct(h) }} className={!live && hour === h ? "on" : ""} onClick={() => onHour(h)} aria-label={`Show ${hourLabel(h)}`}>
                {hourShort(h)}
              </button>
            ))}
          </div>
        </div>
        {live ? (
          <span className="hour-badge live">{hourLabel(hour)}</span>
        ) : (
          <button className="hour-badge" onClick={onLive} title="Clear and go back to Live" aria-label={`${hourLabel(hour)} selected. Clear and go back to Live`}>
            {hourLabel(hour)} <span aria-hidden="true">×</span>
          </button>
        )}
      </div>
      <p className="time-caption" aria-live="polite" title="Hourly heat is a rule-based estimate from each zone's 2 PM peak, not a measurement.">
        {live ? "Live" : "Showing"} {hourLabel(hour)} · {hourNote(hour)}
      </p>
    </div>
  );
}
