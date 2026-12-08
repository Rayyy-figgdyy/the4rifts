import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { DeepDive, Meta, Square } from "./types";
import { EYES, IDLE, PALETTE, WAVE } from "./rangerSprite";
import { createPortal } from "react-dom";
import { degC, pct } from "./format";
import { actionLabel, cooling } from "./impact";
import { STARTER_CHIPS, answer, type Answer } from "./qa";

// Renamed with the UrbanLens rebrand, so everyone sees the new tour once.
const DONE_KEY = "urbanlens.tourDone";
const POS_KEY = "urbanlens.rangerPos";
/** Mascot size, gap kept from every viewport edge, and how far the pointer must move to count as a drag. */
const SIZE = 64;
/** Size of the badge he shrinks to while the zone drawer is open. */
const BADGE = 40;
/** Gap kept from the browser window's edges (the whole window, not the map). */
const MARGIN = 8;
const DRAG_THRESHOLD = 5;

type Point = { x: number; y: number };

/** Keep the mascot fully inside the browser window, at least MARGIN from every edge. */
function clampToViewport(p: Point, size = SIZE): Point {
  const maxX = Math.max(MARGIN, window.innerWidth - MARGIN - size);
  const maxY = Math.max(MARGIN, window.innerHeight - MARGIN - size);
  return { x: Math.min(maxX, Math.max(MARGIN, p.x)), y: Math.min(maxY, Math.max(MARGIN, p.y)) };
}

/** Bottom right, above the reset button and map credits; on phones, above the stacked sidebar. */
function defaultPosition(): Point {
  const fromBottom = window.innerWidth <= 760 ? window.innerHeight * 0.45 + 12 : 72;
  return clampToViewport({ x: window.innerWidth - 16 - SIZE, y: window.innerHeight - fromBottom - SIZE });
}

/** Badge spot while the drawer is open and he hasn't been dragged: the gap right of the drawer. */
function defaultBadgePosition(): Point {
  return clampToViewport({ x: window.innerWidth - 10 - BADGE, y: window.innerHeight - 72 - BADGE }, BADGE);
}

function savedPosition(): Point | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(POS_KEY) ?? "null");
    return p && typeof p.x === "number" && typeof p.y === "number" ? p : null;
  } catch {
    return null;
  }
}

type Side = "above" | "below" | "right" | "left";
interface Placement {
  left: number;
  top: number;
  side: Side;
  /** Tail offset along the bubble edge that faces the mascot, px. */
  tail: number;
}

/**
 * Where the speech bubble goes, wherever he's been dragged. Above him by default, extending to his left;
 * below him near the top; to his right near the left edge (over the sidebar); beside him on the left near the
 * right edge when there's no room above or below. Always clamped inside the browser window.
 */
function placeBubble(m: DOMRect, bw: number, bh: number): Placement {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const gap = 12;
  const clampX = (x: number) => Math.min(vw - MARGIN - bw, Math.max(MARGIN, x));
  const clampY = (y: number) => Math.min(vh - MARGIN - bh, Math.max(MARGIN, y));
  const sideways = (side: "left" | "right"): Placement => {
    const top = clampY(m.top + m.height / 2 - bh / 2);
    const left = clampX(side === "right" ? m.right + gap : m.left - gap - bw);
    return { left, top, side, tail: m.top + m.height / 2 - top };
  };
  const vertical = (side: "above" | "below"): Placement => {
    // Extend towards whichever side has room: to his left by default (and near the right edge), to his right
    // near the left edge.
    const left = clampX(m.right - bw >= MARGIN ? m.right - bw : m.left);
    const top = clampY(side === "above" ? m.top - gap - bh : m.bottom + gap);
    return { left, top, side, tail: m.left + m.width / 2 - left };
  };
  const fitsAbove = m.top - gap - bh >= MARGIN;
  const fitsBelow = m.bottom + gap + bh <= vh - MARGIN;
  const fitsRight = m.right + gap + bw <= vw - MARGIN;
  const fitsLeft = m.left - gap - bw >= MARGIN;
  const canExtendLeft = m.right - bw >= MARGIN;
  // Near the left edge (e.g. over the sidebar): to his right.
  if (!canExtendLeft && fitsRight) return sideways("right");
  if (fitsAbove) return vertical("above");
  // Near the top: below him.
  if (fitsBelow) return vertical("below");
  // No room above or below (e.g. a tall chat bubble): beside him, left near the right edge.
  if (fitsLeft) return sideways("left");
  if (fitsRight) return sideways("right");
  return vertical("above");
}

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

  // Position: dragged by the user (kept for the session), otherwise the bottom-right default.
  const [pos, setPos] = useState<Point | null>(savedPosition);
  const [, setViewport] = useState(0);
  useEffect(() => {
    const onResize = () => setViewport((n) => n + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  // He can sit anywhere in the window, over the sidebar, the drawer or the map controls.
  const size = drawerOpen ? BADGE : SIZE;
  const at = pos ? clampToViewport(pos, size) : drawerOpen ? defaultBadgePosition() : defaultPosition();

  // Pointer dragging (mouse, trackpad, touch). Under DRAG_THRESHOLD px of movement it's a click.
  const drag = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    // Capture the pointer so fast drags across the sidebar edge or map controls never drop.
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: at.x, oy: at.y, moved: false };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (!d.moved) {
      d.moved = true;
      setDragging(true);
    }
    setPos(clampToViewport({ x: d.ox + dx, y: d.oy + dy }, size));
  };
  const endDrag = (e: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d.moved) {
      setDragging(false);
      const final = clampToViewport({ x: d.ox + e.clientX - d.sx, y: d.oy + e.clientY - d.sy }, size);
      setPos(final);
      try {
        sessionStorage.setItem(POS_KEY, JSON.stringify(final));
      } catch {
        // Storage blocked: the position just isn't remembered.
      }
    } else if (!cancelled) {
      onMascot();
    }
  };

  // Speech bubble placement, measured before paint and kept up to date as the bubble grows.
  const mascotRef = useRef<HTMLButtonElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Placement | null>(null);
  useLayoutEffect(() => {
    const b = bubbleRef.current;
    const m = mascotRef.current;
    if (!showBubble || !b || !m) {
      setPlace(null);
      return;
    }
    const update = () => setPlace(placeBubble(m.getBoundingClientRect(), b.offsetWidth, b.offsetHeight));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(b);
    return () => ro.disconnect();
  }, [showBubble, at.x, at.y, mode, step]);

  // Portal to <body>, outside the map and the app layout, so nothing can clip him or sit above him.
  return createPortal(
    <>
      {rect && (
        <div
          className="tour-ring"
          aria-hidden="true"
          style={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12 }}
        />
      )}
      <div
        className={`ranger${drawerOpen ? " ranger-badge" : ""}${mode === "chat" && showBubble ? " ranger-chatting" : ""}${dragging ? " dragging" : ""}`}
        style={{ left: at.x, top: at.y, right: "auto", bottom: "auto" }}
      >
        {showBubble && (
          <div
            ref={bubbleRef}
            className={`ranger-bubble side-${place?.side ?? "above"}`}
            style={
              place
                ? ({ left: place.left, top: place.top, "--tail": `${place.tail}px` } as CSSProperties)
                : { left: 0, top: 0, visibility: "hidden" }
            }
            role="dialog"
            aria-label="Ranger Ah Boy guide"
            aria-live="polite"
          >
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
            className={`ranger-guide-pill${at.x < 110 ? " pill-right" : ""}`}
            // Same as clicking him: opens his menu (Ask me, Replay tour, Hotspot tip).
            onClick={() => setMode("menu")}
          >
            Click me!
          </button>
        )}
        <button
          ref={mascotRef}
          className="ranger-mascot"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => endDrag(e, false)}
          onPointerCancel={(e) => endDrag(e, true)}
          onLostPointerCapture={(e) => endDrag(e, true)}
          // Pointer clicks are handled in onPointerUp; this only catches keyboard activation (Enter / Space).
          onClick={(e) => e.detail === 0 && onMascot()}
          aria-label={drawerOpen ? "Ranger Ah Boy (close the zone details to use the guide; drag to move him)" : "Ranger Ah Boy: open the guide. Drag to move him."}
          title={drawerOpen ? "Close the zone details to use the guide (drag to move)" : "Ranger Ah Boy (drag to move)"}
        >
          <RangerSprite speaking={showBubble} size={drawerOpen ? 32 : SIZE} />
        </button>
      </div>
    </>,
    document.body,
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
