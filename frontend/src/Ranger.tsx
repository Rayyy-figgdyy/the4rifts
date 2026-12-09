import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { DeepDive, Meta, Square } from "./types";
import { createPortal } from "react-dom";
import { degC, pct } from "./format";
import { actionLabel, cooling } from "./impact";
import { STARTER_CHIPS, answer, type Answer } from "./qa";

// Renamed with the UrbanLens rebrand, so everyone sees the new tour once.
const DONE_KEY = "urbanlens.tourDone";
const POS_KEY = "urbanlens.rangerPos";
/** Mascot size, gap kept from every viewport edge, and how far the pointer must move to count as a drag. */
const SIZE = 72;
/** Size of the badge he shrinks to while the zone drawer is open. */
const BADGE = 40;
/** Fallback gap from the window's edges, used only if the map area is too small to hold him. */
const MARGIN = 8;
const DRAG_THRESHOLD = 5;
/** Padding inside the open map area; extra room at the bottom for the map credits bar. */
const PAD = 12;
const PAD_BOTTOM = 36;

type Point = { x: number; y: number };

/** Where his top-left corner may go: inside the open map area, between the sidebar and the drawer. */
interface Area {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * The open map area, measured from the page: right of the left sidebar, left of the open square drawer,
 * 12 px from the top, and 36 px above the bottom (map credits). On phones the sidebar sits under the map
 * rather than beside it, so the map's own bottom edge is used instead. Falls back to the whole window if
 * the area is too small for him (e.g. a full-width drawer on a phone).
 */
function mapArea(size: number): Area {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const map = document.querySelector(".map-wrap")?.getBoundingClientRect();
  const sidebar = document.querySelector(".sidebar")?.getBoundingClientRect();
  const drawer = document.querySelector(".details")?.getBoundingClientRect();
  let left = map ? Math.max(0, map.left) : 0;
  let right = map ? Math.min(vw, map.right) : vw;
  const top = map ? Math.max(0, map.top) : 0;
  const bottom = map ? Math.min(vh, map.bottom) : vh;
  // The sidebar floats over the left of the map on desktop.
  if (sidebar && sidebar.width > 0 && sidebar.top < bottom && sidebar.bottom > top && sidebar.left < (left + right) / 2) {
    left = Math.max(left, sidebar.right);
  }
  if (drawer && drawer.width > 0) right = Math.min(right, drawer.left);
  const a = { minX: left + PAD, maxX: right - size - PAD, minY: top + PAD, maxY: bottom - size - PAD_BOTTOM };
  if (a.maxX < a.minX || a.maxY < a.minY) {
    return { minX: MARGIN, maxX: Math.max(MARGIN, vw - MARGIN - size), minY: MARGIN, maxY: Math.max(MARGIN, vh - MARGIN - size) };
  }
  return a;
}

const sameArea = (a: Area, b: Area) => a.minX === b.minX && a.maxX === b.maxX && a.minY === b.minY && a.maxY === b.maxY;

function clampTo(p: Point, a: Area): Point {
  return { x: Math.min(a.maxX, Math.max(a.minX, p.x)), y: Math.min(a.maxY, Math.max(a.minY, p.y)) };
}

/** Bottom right of the map area, above the reset button and map credits. */
function defaultPosition(a: Area, size: number): Point {
  return clampTo({ x: a.maxX, y: window.innerHeight - 72 - size }, a);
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
 * below him near the top; to his right near the sidebar; beside him on the left near the drawer or the right
 * edge when there's no room above or below. Always clamped inside the open map area, like him.
 */
function placeBubble(m: DOMRect, bw: number, bh: number, area: Area, size: number): Placement {
  // The same map area as the mascot: right of the sidebar, left of the drawer, above the map credits.
  const [L, R, T, B] = [area.minX, area.maxX + size, area.minY, area.maxY + size];
  const gap = 12;
  const clampX = (x: number) => Math.max(L, Math.min(R - bw, x));
  const clampY = (y: number) => Math.max(T, Math.min(B - bh, y));
  const sideways = (side: "left" | "right"): Placement => {
    const top = clampY(m.top + m.height / 2 - bh / 2);
    const left = clampX(side === "right" ? m.right + gap : m.left - gap - bw);
    return { left, top, side, tail: m.top + m.height / 2 - top };
  };
  const vertical = (side: "above" | "below"): Placement => {
    // Extend towards whichever side has room: to his left by default (and near the right edge), to his right
    // near the left edge.
    const left = clampX(m.right - bw >= L ? m.right - bw : m.left);
    const top = clampY(side === "above" ? m.top - gap - bh : m.bottom + gap);
    return { left, top, side, tail: m.left + m.width / 2 - left };
  };
  const fitsAbove = m.top - gap - bh >= T;
  const fitsBelow = m.bottom + gap + bh <= B;
  const fitsRight = m.right + gap + bw <= R;
  const fitsLeft = m.left - gap - bw >= L;
  const canExtendLeft = m.right - bw >= L;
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

/**
 * Stepped pixel speech tail (2 px pixels, #1e293b outline, white fill), 14 × 8 px pointing down. Its top row
 * is white with outline ends, so it covers the balloon's border where they join and the two read as one shape.
 */
const TAIL_DOWN = ["KWWWWWK", ".KWWWK.", "..KWK..", "...K..."];
export type TailDir = "down" | "up" | "left" | "right";
function tailRows(dir: TailDir): string[] {
  if (dir === "down") return TAIL_DOWN;
  if (dir === "up") return [...TAIL_DOWN].reverse();
  // Transposed: base on the left, tip on the right.
  const rightward = TAIL_DOWN[0].split("").map((_, x) => TAIL_DOWN.map((row) => row[x]).join(""));
  return dir === "right" ? rightward : rightward.map((r) => r.split("").reverse().join(""));
}

export function PixelTail({ dir, className = "" }: { dir: TailDir; className?: string }) {
  const rows = tailRows(dir);
  return (
    <svg
      className={`pixel-tail ${dir} ${className}`}
      width={rows[0].length * 2}
      height={rows.length * 2}
      viewBox={`0 0 ${rows[0].length} ${rows.length}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {rows.flatMap((row, y) =>
        row.split("").map((ch, x) =>
          ch === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={ch === "K" ? "#1e293b" : "#ffffff"} />,
        ),
      )}
    </svg>
  );
}

/**
 * Ranger Ah Boy's sprite sheet: 8 columns × 5 rows of 135 × 134 px frames on a transparent background.
 * Made from frontend/public/ranger-ah-boy-sheet.jpg: the grey background was keyed out and every pose was
 * re-centred on its hat and feet, so frames line up when they change.
 */
const SHEET_URL = "ranger-ah-boy-sprites.webp";
const SHEET = { cols: 8, rows: 5, frameW: 135, frameH: 134 };
type Frame = readonly [row: number, col: number];
const POSE = {
  /** Standing, front, hands at his sides (Row 1, Col 2). */
  idle: [0, 1],
  /** Waving with a thumbs-up (Row 5, Col 8): shown with the "Psst!" balloon. */
  wave: [4, 7],
} as const satisfies Record<string, Frame>;
/** Running cycle: Row 3, all 8 columns. */
const RUN_ROW = 2;
const RUN_FRAME_MS = 75;
/** One pose per walkthrough step: open map, pointing, binoculars, thumbs-up wave. */
const TOUR_POSES: Frame[] = [[4, 0], [3, 2], [3, 3], [4, 7]];
// Start loading the sheet straight away, so the first pose doesn't flash in.
if (typeof Image !== "undefined") new Image().src = SHEET_URL;

/** One frame of the sheet, scaled to `size` px tall; `flip` mirrors him to face left. */
function RangerSprite({ frame, flip, size }: { frame: Frame; flip: boolean; size: number }) {
  const scale = size / SHEET.frameH;
  const w = Math.round(SHEET.frameW * scale);
  const [row, col] = frame;
  return (
    <span className="ranger-figure" style={{ width: w, height: size }} aria-hidden="true">
      <span
        className={`ranger-sheet${flip ? " flip" : ""}`}
        style={{
          width: w,
          height: size,
          backgroundImage: `url(${SHEET_URL})`,
          backgroundSize: `${SHEET.cols * SHEET.frameW * scale}px ${SHEET.rows * SHEET.frameH * scale}px`,
          backgroundPosition: `${-col * SHEET.frameW * scale}px ${-row * SHEET.frameH * scale}px`,
        }}
      />
    </span>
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
  // He stays inside the open map area: never over the sidebar or the open drawer, never under the credits.
  // The area is re-measured after every render (the drawer mounts with the same render that opens it) and
  // on window resize.
  const size = drawerOpen ? BADGE : SIZE;
  const [area, setArea] = useState<Area>(() => mapArea(size));
  useLayoutEffect(() => {
    const a = mapArea(size);
    if (!sameArea(a, area)) setArea(a);
  });
  const at = clampTo(pos ?? defaultPosition(area, size), area);
  // Idle balloon: above-left of his head; above-right near the sidebar; beside his mouth near the top.
  const psstSide: "left" | "right" = at.x - area.minX < 190 ? "right" : "left";
  const psstLevel: "above" | "side" = at.y - area.minY < 34 ? "side" : "above";

  // Pointer dragging (mouse, trackpad, touch). Under DRAG_THRESHOLD px of movement it's a click.
  const drag = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  // Running while dragged: Row 3 cycles every RUN_FRAME_MS while the pointer keeps moving, and he faces the
  // way he's being dragged (deltaX beyond ±0.5 px per move).
  const prevX = useRef(0);
  const lastMoveAt = useRef(0);
  const [running, setRunning] = useState(false);
  const [runFrame, setRunFrame] = useState(0);
  const [facing, setFacing] = useState<"left" | "right">("right");
  useEffect(() => {
    if (!dragging) {
      setRunning(false);
      return;
    }
    const t = window.setInterval(() => {
      const moving = performance.now() - lastMoveAt.current < 140;
      setRunning(moving);
      if (moving) setRunFrame((f) => (f + 1) % SHEET.cols);
    }, RUN_FRAME_MS);
    return () => window.clearInterval(t);
  }, [dragging]);
  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    // Capture the pointer so fast drags across the sidebar edge or map controls never drop.
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: at.x, oy: at.y, moved: false };
    prevX.current = e.clientX;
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
      setRunning(true);
    }
    const deltaX = e.clientX - prevX.current;
    prevX.current = e.clientX;
    if (deltaX < -0.5) setFacing("left");
    else if (deltaX > 0.5) setFacing("right");
    lastMoveAt.current = performance.now();
    setPos(clampTo({ x: d.ox + dx, y: d.oy + dy }, mapArea(size)));
  };
  const endDrag = (e: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d.moved) {
      setDragging(false);
      const final = clampTo({ x: d.ox + e.clientX - d.sx, y: d.oy + e.clientY - d.sy }, mapArea(size));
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
    const update = () => setPlace(placeBubble(m.getBoundingClientRect(), b.offsetWidth, b.offsetHeight, area, size));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(b);
    return () => ro.disconnect();
  }, [showBubble, at.x, at.y, mode, step, area, size]);

  // Pose: running while dragged; one pose per tour step; waving with the "Psst!" balloon; otherwise standing.
  const tourStep = mode === "tour" && showBubble;
  const frame: Frame = running
    ? [RUN_ROW, runFrame]
    : drawerOpen || dragging
      ? POSE.idle
      : tourStep
        ? TOUR_POSES[Math.min(step, TOUR_POSES.length - 1)]
        : !open
          ? POSE.wave
          : POSE.idle;
  // Pointing and binocular steps face the part of the page they're about (the sidebar is usually to his left).
  const looksAtTarget = tourStep && !running && (step === 1 || step === 2) && rect;
  const flip = looksAtTarget ? rect.left + rect.width / 2 < at.x + size / 2 : facing === "left";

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
        className={`ranger${!open && !drawerOpen ? " psst" : ""}${drawerOpen ? " ranger-badge" : ""}${mode === "chat" && showBubble ? " ranger-chatting" : ""}${dragging ? " dragging" : ""}`}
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
            <PixelTail dir={({ above: "down", below: "up", right: "left", left: "right" } as const)[place?.side ?? "above"]} />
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
            className={`ranger-psst h-${psstSide} v-${psstLevel}`}
            // Starts the walkthrough; clicking him opens his menu (Ask me, Replay tour, Hotspot tip).
            onClick={() => {
              setStep(0);
              setMode("tour");
            }}
          >
            Psst! Click me for a tour!
            <PixelTail dir={psstLevel === "side" ? (psstSide === "left" ? "right" : "left") : "down"} />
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
          <RangerSprite frame={frame} flip={flip} size={drawerOpen ? 34 : SIZE} />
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
