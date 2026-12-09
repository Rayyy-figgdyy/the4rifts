import { hourLabel, hourNote, type TimeOfDay } from "./timeOfDay";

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
 * Top of the map, one slim row: a Live button (left), an hourly slider from 12 AM to 11 PM (centre) and the time badge
 * (right), which returns to Live when clicked while a custom hour is picked. A one-line status pill sits underneath.
 */
export function TimeControl({ hour, live, onHour, onLive }: Props) {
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
        </div>
        {live ? (
          <span className="hour-badge live">{hourLabel(hour)}</span>
        ) : (
          <button className="hour-badge" onClick={onLive} title="Clear and go back to Live" aria-label={`${hourLabel(hour)} selected. Clear and go back to Live`}>
            <span>{hourLabel(hour)}</span>
            <span className="hour-badge-x" aria-hidden="true">
              ×
            </span>
          </button>
        )}
      </div>
      <p className="time-caption" aria-live="polite" title="Hourly heat is a rule-based estimate from each zone's 2 PM peak, not a measurement.">
        {live ? "Live" : "Showing"} {hourLabel(hour)} · {hourNote(hour)}
      </p>
    </div>
  );
}
