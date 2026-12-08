import { useEffect, useMemo, useRef, useState } from "react";
import type { DeepDive, Meta, Square } from "./types";
import { EYES, IDLE, PALETTE, WAVE } from "./rangerSprite";
import { degC, pct } from "./format";
import { actionLabel, cooling } from "./impact";
import { STARTER_CHIPS, answer, type Answer } from "./qa";

// Renamed with the UrbanLens rebrand, so everyone sees the new tour once.
const DONE_KEY = "urbanlens.tourDone";

/** One SVG rect per horizontal run of same-coloured pixels, drawn with crisp edges. */
function Sprite({ rows }: { rows: string[] }) {
  const rects = useMemo(() => {
    const out: { x: number; y: number; w: number; fill: string }[] = [];
    rows.forEach((row, y) => {
      let x = 0;
      while (x < row.length) {
        const ch = row[x];
        let end = x + 1;
        while (end < row.length && row[end] === ch) end++;
        if (ch !== ".") out.push({ x, y, w: end - x, fill: PALETTE[ch] });
        x = end;
      }
    });
    return out;
  }, [rows]);
  return (
    <g>
      {rects.map((r) => (
        <rect key={`${r.x}-${r.y}`} x={r.x} y={r.y} width={r.w} height={1} fill={r.fill} />
      ))}
    </g>
  );
}

/** Idle: gentle bob and blink. Speaking: alternates idle and waving frames. */
function RangerSprite({ speaking, size }: { speaking: boolean; size: number }) {
  return (
    <svg
      className={`ranger-sprite${speaking ? " speaking" : ""}`}
      viewBox="0 0 32 32"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <g className="ranger-frame-idle">
        <Sprite rows={IDLE} />
      </g>
      <g className="ranger-frame-wave">
        <Sprite rows={WAVE} />
      </g>
      <g className="ranger-lids">
        {EYES.map(([x, y]) => (
          <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={PALETTE.S} />
        ))}
      </g>
    </svg>
  );
}

interface Step {
  /** CSS selector of the part of the page to highlight, if any. */
  target?: string;
  text: string;
}

interface Props {
  meta: Meta;
  squares: Square[];
  deepDives: DeepDive[];
  /** The square drawer is open: shrink to a small badge so nothing overlaps it. */
  drawerOpen: boolean;
  onSelect: (id: string) => void;
}

type Mode = "closed" | "tour" | "menu" | "tip" | "chat";

type Message = ({ from: "user" } & Pick<Answer, "text">) | ({ from: "ranger" } & Answer);

export function Ranger({ meta, squares, deepDives, drawerOpen, onSelect }: Props) {
  const [mode, setMode] = useState<Mode>("closed");
  const [step, setStep] = useState(0);
  const [tip, setTip] = useState<Square | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const logRef = useRef<HTMLDivElement>(null);

  const ask = (question: string) => {
    const q = question.trim();
    if (!q) return;
    setMessages((cur) => [...cur, { from: "user", text: q }, { from: "ranger", ...answer(q, { squares, meta, deepDives }) }]);
    setDraft("");
  };
  const openChat = () => {
    if (!messages.length) {
      setMessages([{ from: "ranger", text: "Ask me about any town, zone or ranking, or how the numbers work. I answer from UrbanLens's own data.", chips: STARTER_CHIPS }]);
    }
    setMode("chat");
  };
  // Keep the newest message in view.
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [messages, mode, drawerOpen]);

  const steps: Step[] = useMemo(() => {
    const t = meta.targets;
    const byName = (n: string) => deepDives.find((d) => d.name.startsWith(n))?.name.split(" (")[0];
    const examples = [byName("Tanjong Pagar"), byName("Tampines")].filter(Boolean);
    const dives = examples.length ? examples : deepDives.slice(0, 2).map((d) => d.name.split(" (")[0]);
    return [
      {
        target: '[data-tour="kpis"]',
        text: `Hello! I'm Ranger Ah Boy, your UrbanLens guide. We split Singapore into 1 km² zones and check its ${meta.mainland.squares} mainland zones to see which neighbourhoods need more greenery (target ${t.greenery_pct_min}%) or afternoon cooling (target ${t.tmax_mean_c_max}°C).`,
      },
      {
        target: '[data-tour="modes"]',
        text: "Use Map view on the left to switch between zones needing action, green cover, afternoon heat, and tree shade.",
      },
      {
        target: deepDives.length ? '[data-tour="deep-dives"]' : '[data-tour="priority"]',
        text: `Click any square on the map${dives.length ? `—or try a quick Deep dive like ${dives.join(" or ")}—` : " "}to inspect heat, carbon, and crowd exposure.`,
      },
      {
        target: ".map-wrap",
        text: "Inside a zone, tick the greening actions to test how much we can cool the area and absorb carbon. Click me anytime for a replay!",
      },
    ];
  }, [meta, deepDives]);

  // Hotspots for tips: the 40 hottest flagged mainland squares that are mostly land.
  const hotspots = useMemo(
    () =>
      squares
        .filter((s) => s.flagged && !s.offshore && s.land >= 0.5 && s.water < 50)
        .sort((a, b) => b.tmax - a.tmax)
        .slice(0, 40),
    [squares],
  );

  // First visit in this browser session: start the tour.
  useEffect(() => {
    let done = false;
    try {
      done = sessionStorage.getItem(DONE_KEY) === "1";
    } catch {
      // Storage blocked (private mode settings): just show the tour.
    }
    if (done) return;
    const t = window.setTimeout(() => setMode("tour"), 700);
    return () => window.clearTimeout(t);
  }, []);

  const finishTour = () => {
    try {
      sessionStorage.setItem(DONE_KEY, "1");
    } catch {
      // Ignore: the tour simply shows again next time.
    }
    setMode("closed");
  };
  const close = () => (mode === "tour" ? finishTour() : setMode("closed"));

  const open = mode !== "closed";
  const showBubble = open && !drawerOpen;

  // Esc dismisses the bubble (the drawer has its own Esc handler; the bubble is hidden while it's open).
  useEffect(() => {
    if (!showBubble) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const target = mode === "tour" && showBubble ? steps[step]?.target : undefined;
  const rect = useTargetRect(target);

  const randomTip = () => {
    if (!hotspots.length) return;
    setTip(hotspots[Math.floor(Math.random() * hotspots.length)]);
    setMode("tip");
  };

  const onMascot = () => {
    if (drawerOpen) return;
    setMode(open ? "closed" : "menu");
  };

  return (
    <>
      {rect && (
        <div
          className="tour-ring"
          aria-hidden="true"
          style={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12 }}
        />
      )}
      <div className={`ranger${drawerOpen ? " ranger-badge" : ""}${mode === "chat" && showBubble ? " ranger-chatting" : ""}`}>
        {showBubble && (
          <div className="ranger-bubble" role="dialog" aria-label="Ranger Ah Boy guide" aria-live="polite">
            <div className="ranger-bubble-head">
              <span className="ranger-name">Ranger Ah Boy</span>
              {mode === "tour" && (
                <span className="ranger-steps" aria-label={`Step ${step + 1} of ${steps.length}`}>
                  {steps.map((_, i) => (
                    <i key={i} className={i <= step ? "on" : ""} />
                  ))}
                  <b>
                    {step + 1}/{steps.length}
                  </b>
                </span>
              )}
              {mode !== "tour" && (
                <button className="ranger-x" aria-label="Close guide" onClick={close}>
                  ×
                </button>
              )}
            </div>

            {mode === "tour" && (
              <>
                <p>{steps[step].text}</p>
                <div className="ranger-actions">
                  <button className="ranger-skip" onClick={finishTour}>
                    Skip
                  </button>
                  {step > 0 && (
                    <button className="ranger-btn ghost" onClick={() => setStep(step - 1)}>
                      Back
                    </button>
                  )}
                  <button
                    className="ranger-btn"
                    autoFocus
                    onClick={() => (step < steps.length - 1 ? setStep(step + 1) : finishTour())}
                  >
                    {step < steps.length - 1 ? "Next" : "Done"}
                  </button>
                </div>
              </>
            )}

            {mode === "menu" && (
              <>
                <p>Need a hand? Ask me a question, replay the tour, or I'll point you to a hotspot.</p>
                <div className="ranger-actions">
                  <button className="ranger-btn" onClick={openChat}>
                    Ask me
                  </button>
                  <button
                    className="ranger-btn ghost"
                    onClick={() => {
                      setStep(0);
                      setMode("tour");
                    }}
                  >
                    Replay tour
                  </button>
                  <button className="ranger-btn ghost" onClick={randomTip} disabled={!hotspots.length}>
                    Hotspot tip
                  </button>
                </div>
              </>
            )}

            {mode === "chat" && (
              <>
                <div className="ranger-log" ref={logRef}>
                  {messages.map((m, i) =>
                    m.from === "user" ? (
                      <div key={i} className="msg msg-user">
                        {m.text}
                      </div>
                    ) : (
                      <div key={i} className="msg msg-ranger">
                        <div className="msg-text">{m.text}</div>
                        {m.picks && m.picks.length > 0 && (
                          <div className="msg-picks">
                            {m.picks.map((s) => (
                              <button key={s.id} onClick={() => onSelect(s.id)}>
                                Show {s.area} {s.id}
                              </button>
                            ))}
                          </div>
                        )}
                        {i === messages.length - 1 && m.chips && (
                          <div className="msg-chips">
                            {m.chips.map((c) => (
                              <button key={c} onClick={() => ask(c)}>
                                {c}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ),
                  )}
                </div>
                <form
                  className="ranger-ask"
                  onSubmit={(e) => {
                    e.preventDefault();
                    ask(draft);
                  }}
                >
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="e.g. How green is Bedok?"
                    aria-label="Ask Ranger Ah Boy a question"
                    maxLength={200}
                    autoFocus
                  />
                  <button className="ranger-btn" type="submit" disabled={!draft.trim()}>
                    Ask
                  </button>
                </form>
              </>
            )}

            {mode === "tip" && tip && (
              <>
                <p>
                  <b>
                    {tip.area} · {tip.id}
                  </b>{" "}
                  runs at an estimated {degC(tip.tmax)} with {pct(tip.green)} greenery.
                  {tip.recs[0] && (
                    <>
                      {" "}
                      Best fix: {actionLabel(tip, tip.recs[0].option).toLowerCase()} ({cooling(tip.recs[0].air)}).
                    </>
                  )}
                </p>
                <div className="ranger-actions">
                  <button className="ranger-btn ghost" onClick={randomTip}>
                    Another
                  </button>
                  <button
                    className="ranger-btn"
                    onClick={() => {
                      onSelect(tip.id);
                      setMode("closed");
                    }}
                  >
                    Show me
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {!open && !drawerOpen && (
          <button
            className="ranger-guide-pill"
            onClick={() => {
              setStep(0);
              setMode("tour");
            }}
          >
            Tour
          </button>
        )}
        <button
          className="ranger-mascot"
          onClick={onMascot}
          aria-label={drawerOpen ? "Ranger Ah Boy (close the zone details to use the guide)" : "Ranger Ah Boy: open the guide"}
          title={drawerOpen ? "Close the zone details to use the guide" : "Ranger Ah Boy"}
        >
          <RangerSprite speaking={showBubble} size={drawerOpen ? 32 : 64} />
        </button>
      </div>
    </>
  );
}

/** Page position of the element matching `selector`, kept up to date while it scrolls or resizes. */
function useTargetRect(selector?: string) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!selector) {
      setRect(null);
      return;
    }
    const el = document.querySelector(selector);
    if (!el) {
      setRect(null);
      return;
    }
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    let frame = 0;
    let last = "";
    const tick = () => {
      const r = el.getBoundingClientRect();
      const key = `${r.left},${r.top},${r.width},${r.height}`;
      if (key !== last) {
        last = key;
        setRect(r);
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [selector]);
  return rect;
}
