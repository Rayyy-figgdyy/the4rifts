import { REGIONS } from "./regions.js";

const fmt = (v, digits = 2) =>
  typeof v === "number" ? v.toFixed(digits) : "–";

export default function Sidebar({
  counts,
  colorBy,
  setColorBy,
  activeRegions,
  toggleRegion,
  showExcluded,
  setShowExcluded,
  selected,
  clearSelected,
  onReset,
}) {
  return (
    <aside className="panel">
      <div className="panel-scroll">
        <section className="section">
          <div className="section-head">
            <h2>
              Regions{" "}
              <span className="muted">
                {activeRegions.length} of {REGIONS.length}
              </span>
            </h2>
          </div>
          <ul className="rows">
            {REGIONS.map((r) => {
              const on = activeRegions.includes(r.name);
              return (
                <li key={r.name}>
                  <button
                    className={`row ${on ? "" : "row-off"}`}
                    onClick={() => toggleRegion(r.name)}
                  >
                    <span className="dot" style={{ background: r.color }} />
                    <span className="row-main">
                      <span className="row-title">
                        {r.name.replace(" Region", "")}
                      </span>
                      <span className="row-sub">Region</span>
                    </span>
                    <span className="row-value">
                      {counts.byRegion[r.name] ?? 0} squares
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="section bordered">
          <h3>Colour by</h3>
          <div className="btn-grid two">
            <button
              className={`opt ${colorBy === "region" ? "on" : ""}`}
              onClick={() => setColorBy("region")}
            >
              Region
            </button>
            <button
              className={`opt ${colorBy === "land" ? "on" : ""}`}
              onClick={() => setColorBy("land")}
            >
              Land share
            </button>
            <button className="opt" disabled title="Needs Phase 3 data">
              Greenery %
            </button>
            <button className="opt" disabled title="Needs Phase 2 data">
              Max temperature
            </button>
          </div>
        </section>

        <section className="section bordered">
          <h3>Show</h3>
          <div className="btn-grid wrap">
            <button
              className={`opt small ${showExcluded ? "on" : ""}`}
              onClick={() => setShowExcluded(!showExcluded)}
            >
              Offshore islands ({counts.excluded})
            </button>
          </div>
        </section>

        <section className="section bordered">
          <h3>Targets</h3>
          <div className="btn-grid two">
            <div className="opt static">
              <b>Greenery</b>
              <small>At least 50% of the square</small>
            </div>
            <div className="opt static">
              <b>Temperature</b>
              <small>Daily maximum of 32°C or lower</small>
            </div>
          </div>
        </section>

        {selected && (
          <section className="section bordered">
            <div className="section-head">
              <h3>Selected square</h3>
              <button className="link" onClick={clearSelected}>
                Clear
              </button>
            </div>
            <dl className="facts">
              <dt>Square</dt>
              <dd>{selected.cell_id}</dd>
              <dt>Planning area</dt>
              <dd>{selected.planning_area}</dd>
              <dt>Region</dt>
              <dd>{selected.region}</dd>
              <dt>Land area</dt>
              <dd>{fmt(selected.land_area_km2)} km²</dd>
              <dt>Priority list</dt>
              <dd>{selected.priority_excluded ? "Excluded" : "Included"}</dd>
              <dt>Greenery</dt>
              <dd className="muted">Awaiting data</dd>
              <dt>Max temperature</dt>
              <dd className="muted">Awaiting data</dd>
            </dl>
          </section>
        )}
      </div>

      <div className="panel-foot">
        <button className="primary" onClick={onReset}>
          Reset view
        </button>
      </div>
    </aside>
  );
}
