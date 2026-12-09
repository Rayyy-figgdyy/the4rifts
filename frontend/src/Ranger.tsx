import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { DeepDive, Meta, Square } from "./types";
import { createPortal } from "react-dom";
import { footfallScale, optionName } from "./impact";
import { zoneName, type Subzones } from "./format";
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
  let top = map ? Math.max(0, map.top) : 0;
  const bottom = map ? Math.min(vh, map.bottom) : vh;
  // The sidebar floats over the left of the map on desktop.
  if (sidebar && sidebar.width > 0 && sidebar.top < bottom && sidebar.bottom > top && sidebar.left < (left + right) / 2) {
    left = Math.max(left, sidebar.right);
  }
  if (drawer && drawer.width > 0) right = Math.min(right, drawer.left);
  // The time-of-day pill and the Before / After pills sit across the top of the map: stay below them.
  const bar = document.querySelector(".map-top")?.getBoundingClientRect();
  if (bar && bar.height > 0 && bar.right > left && bar.left < right) top = Math.max(top, bar.bottom + 8);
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

/**
 * How long a glide takes: 2.2 ms per pixel from where he is on screen to where he's going, between 0.5 s (short hops)
 * and 1.2 s (runs across the screen), so long runs stay easy to follow. (At 0.9 ms/px every tour run on a laptop
 * screen came out at the 0.5 s minimum.) The CSS transition reads it as --glide-ms.
 */
const glideDuration = (distance: number) => Math.round(Math.min(1200, Math.max(500, distance * 2.2)));

/**
 * Where he lands for a tour step: beside the highlighted box (right of it, left of it, below, above, in that order),
 * inside the open map area, never over the box or the map legend. Picks the spot that needs the least moving
 * once clamped; ties go to the earlier side.
 */
function tourSpot(r: DOMRect, a: Area, size: number): Point {
  // Room between him and the box for the pointer arrow.
  const gap = 44;
  const cx = r.left + r.width / 2 - size / 2;
  const cy = r.top + r.height / 2 - size / 2;
  const ring = { left: r.left - 10, top: r.top - 10, right: r.right + 10, bottom: r.bottom + 10 };
  const legend = document.querySelector(".map-legend")?.getBoundingClientRect();
  const hits = (p: Point, b: { left: number; top: number; right: number; bottom: number }) =>
    p.x < b.right && p.x + size > b.left && p.y < b.bottom && p.y + size > b.top;
  const fit = (p: Point): Point => {
    let q = clampTo(p, a);
    // Keep clear of the legend pill at the bottom left of the map.
    if (legend && legend.width > 0 && hits(q, { left: legend.left - 8, top: legend.top - 8, right: legend.right + 8, bottom: legend.bottom + 8 })) {
      q = clampTo({ x: q.x, y: legend.top - 8 - size }, a);
    }
    return q;
  };
  const wanted: Point[] = [
    { x: r.right + gap, y: cy },
    { x: r.left - gap - size, y: cy },
    { x: cx, y: r.bottom + gap },
    { x: cx, y: r.top - gap - size },
  ];
  let best: { p: Point; cost: number } | null = null;
  for (const w of wanted) {
    const p = fit(w);
    const cost = Math.hypot(p.x - w.x, p.y - w.y) + (hits(p, ring) ? 10000 : 0);
    if (!best || cost < best.cost - 0.5) best = { p, cost };
  }
  return best ? best.p : clampTo({ x: cx, y: cy }, a);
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
/**
 * Where his head is in a frame: every pose was aligned on the hat when the sheet was cleaned, so the hat
 * centre sits ~44% across the frame (measured: 43–47% across the poses) and near the top.
 */
const HEAD_X = 0.44;
const HEAD_Y = 0.18;

function placeBubble(m: DOMRect, bw: number, bh: number, area: Area, size: number, headX: number): Placement {
  // The same map area as the mascot: right of the sidebar, left of the drawer, above the map credits.
  const [L, R, T, B] = [area.minX, area.maxX + size, area.minY, area.maxY + size];
  const gap = 12;
  const clampX = (x: number) => Math.max(L, Math.min(R - bw, x));
  const clampY = (y: number) => Math.max(T, Math.min(B - bh, y));
  const sideways = (side: "left" | "right"): Placement => {
    const top = clampY(m.top + m.height / 2 - bh / 2);
    const left = clampX(side === "right" ? m.right + gap : m.left - gap - bw);
    return { left, top, side, tail: m.top + m.height * HEAD_Y - top };
  };
  const vertical = (side: "above" | "below"): Placement => {
    // Extend towards whichever side has room: to his left by default (and near the right edge), to his right
    // near the left edge.
    const left = clampX(m.right - bw >= L ? m.right - bw : m.left);
    const top = clampY(side === "above" ? m.top - gap - bh : m.bottom + gap);
    return { left, top, side, tail: headX - left };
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
  /** Pointing at a map (Row 5, Col 2): shown while telling a fun fact. */
  explain: [4, 1],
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
  title: string;
  /** CSS selector of the part of the page to highlight, if any. */
  target?: string;
  text: string;
  /** This step is about a zone's drawer, so a zone gets opened for it. */
  needsZone?: boolean;
}

/**
 * Singapore eco fun facts, rotating in his idle balloon. Each has its source, per the team rule
 * that every number shown keeps a record of where it came from.
 */
const FACTS: { text: string; source: string }[] = [
  {
    text: "Did you know? Singapore is warming roughly twice as fast as the global average—making every new street tree count!",
    source: "Meteorological Service Singapore: +0.25°C per decade (1948–2025) vs +0.12°C per decade globally (1951–2012).",
  },
  {
    text: "Fun fact: A mature rain tree's crown can spread 20–30 m wide, shading 300–700 m² of pavement and cooling the air beneath it by 2°C to 4°C.",
    source: "NParks Heritage Trees (Samanea saman crown 20–30 m across); Irawan et al. 2020, IOP Conf. Ser. 528 (3.8°C cooler air under S. saman).",
  },
  {
    text: "Did you know? Under the Singapore Green Plan 2030, Singapore is planting 1 million more trees across the island.",
    source: "NParks OneMillionTrees movement, part of the Singapore Green Plan 2030.",
  },
  {
    text: "Fun fact: Dark asphalt roads can hit 50–60°C under the afternoon sun—far hotter than shaded grass right next to them!",
    source: "Study on heat-mitigating pavement coatings in Singapore (asphalt up to 60°C), Global Cool Cities Alliance.",
  },
  {
    text: "Did you know? Green roofs don't just cool buildings—a Singapore test bed found they keep the roof surface about 7°C cooler than a bare roof in the daytime.",
    source: "Green roof test bed for stormwater management and heat island reduction in Singapore (average 7.3°C, 10 am–4 pm).",
  },
  {
    text: "Fun fact: One mature urban tree absorbs roughly 20–25 kg of CO₂ a year—meaning a neighbourhood grove of 200 trees offsets a car's annual emissions!",
    source: "European Environment Agency (~22 kg CO₂ per mature tree per year); US EPA (4.6 t CO₂ per typical car per year).",
  },
];
const PSST = "Psst! Click me for a tour!";
/** His reaction when a zone's ticked actions make it Shaded & Comfortable, and how long it shows. */
const CHEER_LINE = "Awesome! That neighbourhood walk just got way cooler and shadier!";
const CHEER_MS = 8000;
/**
 * What he says while idle: the tour invitation alternating with the facts (Psst, fact, Psst, fact, …), one line
 * every IDLE_MS. Time-based only; it pauses while he's dragged, during the tour and during a zone reaction.
 */
const IDLE_LINES: { text: string; source?: string }[] = FACTS.flatMap((f) => [{ text: PSST }, f]);
const IDLE_MS = 13000;

/** One-sentence reaction to a clicked zone, from its own numbers. */
function reactionFor(s: Square, busy: boolean): string {
  const streetTrees = s.recs.some((r) => r.option === "street_trees");
  const tryAction = streetTrees ? optionName("street_trees") : s.recs[0] ? optionName(s.recs[0].option) : null;
  if (s.flagged && busy)
    return "Busy commuter hub! Thousands walk through here daily—adding shade near bus stops and MRT exits gives the biggest comfort boost!";
  if (s.reason === "greenery and temperature")
    return `Hotspot alert! Concrete and wide roads trap heat here—${tryAction ? `try ticking ${tryAction} in the Action Plan to see how fast it cools!` : "there's little room left to plant, so every tree here counts!"}`;
  if (s.reason === "temperature")
    return "Leafy already, but afternoons still run hot here—more tree shade over roads and pavements would help most!";
  if (s.reason === "greenery")
    return "Good news: temperatures are manageable here, but adding more Street Trees and Rooftop Gardens will boost carbon capture!";
  return s.canopy >= 25
    ? "Shiok! Dense tree canopy here acts like a natural air-conditioner, keeping afternoon heat in the healthy zone."
    : "Shiok! Plenty of greenery here keeps afternoon heat in the healthy zone.";
}

interface Props {
  meta: Meta;
  squares: Square[];
  deepDives: DeepDive[];
  /** Zone ID → neighbourhood name, so chat names places in words. */
  subzones: Subzones;
  /** Changes each time ticked actions make a zone Shaded & Comfortable; he cheers for a few seconds. */
  cheer: { token: number } | null;
  /** The square drawer is open: shrink to a small badge so nothing overlaps it. */
  drawerOpen: boolean;
  /** The zone whose drawer is open, for his reaction. */
  selected: Square | null;
  /** Open a zone's drawer, or close it with null. */
  onSelect: (id: string | null) => void;
  /** Fly the map back to the whole-island view. */
  onResetView: () => void;
}

type Mode = "closed" | "tour" | "chat";

type Message = ({ from: "user" } & Pick<Answer, "text">) | ({ from: "ranger" } & Answer);

export function Ranger({ meta, squares, deepDives, subzones, cheer, drawerOpen, selected, onSelect, onResetView }: Props) {
  const [mode, setMode] = useState<Mode>("closed");
  const [step, setStep] = useState(0);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const logRef = useRef<HTMLDivElement>(null);

  const ask = (question: string) => {
    const q = question.trim();
    if (!q) return;
    setMessages((cur) => [...cur, { from: "user", text: q }, { from: "ranger", ...answer(q, { squares, meta, deepDives, subzones }) }]);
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



  // Hotspots for tips: the 40 hottest flagged mainland squares that are mostly land.
  // (The tour opens the hottest one for its zone steps if no zone is open.)
  const hotspots = useMemo(
    () =>
      squares
        .filter((s) => s.flagged && !s.offshore && s.land >= 0.5 && s.water < 50)
        .sort((a, b) => b.tmax - a.tmax)
        .slice(0, 40),
    [squares],
  );

  // The 4-step walkthrough: map legend, priority squares, a zone's Action Plan, and the AI action plan button.
  const tourZone = selected ?? hotspots[0] ?? null;
  const steps: Step[] = useMemo(() => {
    const t = meta.targets;
    return [
      {
        title: "Map Legend",
        target: '[data-tour="modes"]',
        text: `Hello! I'm Ranger Ah Boy, your UrbanLens guide. We split Singapore into ${meta.mainland.squares} mainland 1 km² zones. Each is coloured by how it's doing: Healthy & cool, Needs more greenery (under ${t.greenery_pct_min}%), Too hot in afternoons (over ${t.tmax_mean_c_max}°C), or Needs urgent action.`,
      },
      {
        title: "Priority Squares",
        target: '[data-tour="priority"]',
        text: "These are the zones that need help most. Sort them by hottest, least green, most cooling from trees or most commuters, and click one to zoom in.",
      },
      {
        title: "Zone Action Plan",
        target: ".details",
        needsZone: true,
        text: `${tourZone ? `I've opened ${tourZone.area} for you. ` : ""}Its Action Plan shows how hot and green the zone is. Tick Street Trees, Open Ground Trees or Rooftop Gardens, or let AI Auto-Optimize choose for you, to see how much cooler it gets.`,
      },
      {
        title: "AI Action Plan",
        target: ".plan-footer .blueprint-btn",
        needsZone: true,
        text: "Happy with your plan? Tap Create AI Action Plan to review the recommended actions, then Confirm & Apply Plan to add them to your Island Plan. Click me any time for another tour!",
      },
    ];
  }, [meta, tourZone]);

  /** Go to a tour step, opening a zone first if the step is about the zone drawer. */
  // The zone the tour opened itself, if any, so Done can close it without touching a zone the user chose.
  const tourOpened = useRef<string | null>(null);
  const goToStep = (n: number) => {
    if (steps[n]?.needsZone && !selected && tourZone) {
      tourOpened.current = tourZone.id;
      onSelect(tourZone.id);
    }
    setStep(n);
  };
  const startTour = () => {
    goToStep(0);
    setMode("tour");
  };
  /**
   * Done on the last step: end the tour, close the zone the tour opened (a zone the user opened stays), and
   * fly back to the whole island. Ranger Ah Boy then goes back to his idle "Psst!" and fun-fact rotation.
   */
  const completeTour = () => {
    finishTour();
    if (tourOpened.current && selected?.id === tourOpened.current) onSelect(null);
    tourOpened.current = null;
    onResetView();
  };
  const nextStep = () => (step < steps.length - 1 ? goToStep(step + 1) : completeTour());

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
  const showBubble = open;

  // Talk bubble while idle: a reaction to the zone just clicked, otherwise rotating fun facts.
  const footfallOf = useMemo(() => footfallScale(squares), [squares]);
  // Index into IDLE_LINES; 0 is the Psst line, shown on load.
  const [idleIndex, setIdleIndex] = useState(0);
  const [reaction, setReaction] = useState<string | null>(null);
  useEffect(() => {
    if (!selected) {
      setReaction(null);
      return;
    }
    setReaction(reactionFor(selected, footfallOf(selected).level === "High"));
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // A cheer from the drawer replaces his zone reaction for a few seconds, then he goes back to it.
  const selectedNow = useRef(selected);
  selectedNow.current = selected;
  useEffect(() => {
    if (!cheer) return;
    setReaction(CHEER_LINE);
    const t = window.setTimeout(() => {
      const cur = selectedNow.current;
      setReaction(cur ? reactionFor(cur, footfallOf(cur).level === "High") : null);
    }, CHEER_MS);
    return () => window.clearTimeout(t);
  }, [cheer?.token]); // eslint-disable-line react-hooks/exhaustive-deps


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

  const onMascot = () => {
    if (mode === "tour") nextStep();
    else startTour();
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
  // Tour: on each step he glides beside the highlighted box. A drag during the tour wins for the rest of it.
  const [tourPos, setTourPos] = useState<Point | null>(null);
  const manualTour = useRef(false);
  const at = clampTo(tourPos ?? pos ?? defaultPosition(area, size), area);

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
  // Gliding: a GPU transform transition on his position (and his balloon's) whenever he moves without being dragged,
  // with the running frames and a hop. Its length scales with the distance from where he is on screen right now, so a
  // redirect mid-run (Next pressed while he's running) continues smoothly from his current spot.
  const moverRef = useRef<HTMLDivElement>(null);
  const glideMs = useRef(500);
  const lastTarget = useRef(at);
  if (Math.hypot(at.x - lastTarget.current.x, at.y - lastTarget.current.y) >= 2) {
    const live = moverRef.current?.getBoundingClientRect();
    const from = live && live.width > 0 ? { x: live.left, y: live.top } : lastTarget.current;
    glideMs.current = glideDuration(Math.hypot(at.x - from.x, at.y - from.y));
    lastTarget.current = at;
  }
  const [gliding, setGliding] = useState(false);
  const glideTimer = useRef(0);
  const skipGlide = useRef(false);
  const prevAt = useRef(at);
  useLayoutEffect(() => {
    const p = prevAt.current;
    prevAt.current = at;
    if (skipGlide.current) {
      skipGlide.current = false;
      return;
    }
    if (dragging || Math.hypot(at.x - p.x, at.y - p.y) < 2) return;
    if (at.x < p.x - 2) setFacing("left");
    else if (at.x > p.x + 2) setFacing("right");
    setGliding(true);
    window.clearTimeout(glideTimer.current);
    glideTimer.current = window.setTimeout(() => setGliding(false), glideMs.current + 40);
  }, [at.x, at.y, dragging]);
  useEffect(() => () => window.clearTimeout(glideTimer.current), []);
  useEffect(() => {
    if (!gliding) return;
    const t = window.setInterval(() => setRunFrame((f) => (f + 1) % SHEET.cols), RUN_FRAME_MS);
    return () => window.clearInterval(t);
  }, [gliding]);
  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    // Capture the pointer so fast drags across the sidebar edge or map controls never drop.
    e.currentTarget.setPointerCapture(e.pointerId);
    // Start from where he is on screen right now, even mid-glide, and stop the glide there.
    const box = e.currentTarget.closest(".ranger-mover")?.getBoundingClientRect();
    const from = box ? { x: box.left, y: box.top } : at;
    if (gliding) {
      window.clearTimeout(glideTimer.current);
      setGliding(false);
      skipGlide.current = true;
      if (tourPos) setTourPos(from);
      else setPos(from);
    }
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: from.x, oy: from.y, moved: false };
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
      // Manual control wins: no more auto-gliding for the rest of this tour.
      if (mode === "tour") manualTour.current = true;
      setTourPos(null);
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

  const talking = !open;
  const bubbleVisible = showBubble || talking;
  // Idle rotation: only while idle (not dragged, no tour or panel, no zone reaction), on a timer only.
  const idle = talking && !dragging && !reaction;
  useEffect(() => {
    if (!idle) return;
    const t = window.setTimeout(() => setIdleIndex((i) => (i + 1) % IDLE_LINES.length), IDLE_MS);
    return () => window.clearTimeout(t);
  }, [idle, idleIndex]);
  // Back from the tour, a panel or a reaction: start again on "Psst!".
  useEffect(() => {
    if (open || reaction) setIdleIndex(0);
  }, [open, reaction]);

  // Pose: running while dragged; one pose per tour step; waving with the Psst balloon or a reaction; pointing at
  // his map while telling a fact; otherwise standing.
  const tourStep = mode === "tour" && showBubble;
  const rectKey = rect ? [rect.left, rect.top, rect.width, rect.height].map((v) => Math.round(v / 8)).join(",") : "";
  useEffect(() => {
    if (!tourStep) {
      manualTour.current = false;
      setTourPos(null);
      return;
    }
    if (!rect || manualTour.current || dragging) return;
    const spot = tourSpot(rect, mapArea(size), size);
    setTourPos((cur) => (cur && Math.hypot(cur.x - spot.x, cur.y - spot.y) < 4 ? cur : spot));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tourStep, step, rectKey, size]);
  const frame: Frame = running || gliding
    ? [RUN_ROW, runFrame]
    : dragging
      ? POSE.idle
      : tourStep
        ? TOUR_POSES[Math.min(step, TOUR_POSES.length - 1)]
        : talking
          ? reaction || IDLE_LINES[idleIndex].text === PSST
            ? POSE.wave
            : POSE.explain
          : POSE.idle;
  // During the tour he faces the part of the page each step is about.
  const looksAtTarget = tourStep && !running && !gliding && rect;
  const flip = looksAtTarget ? rect.left + rect.width / 2 < at.x + size / 2 : facing === "left";

  // Speech bubble placement, measured before paint and kept up to date as the bubble grows.
  const mascotRef = useRef<HTMLButtonElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Placement | null>(null);
  useLayoutEffect(() => {
    const b = bubbleRef.current;
    const m = mascotRef.current;
    if (!bubbleVisible || !b || !m) {
      setPlace(null);
      return;
    }
    const update = () => {
      // His final position (the DOM rect lags behind while he glides), keeping the button's offset in its container.
      const live = m.getBoundingClientRect();
      const box = m.closest(".ranger-mover")?.getBoundingClientRect();
      const r = box ? new DOMRect(at.x + live.left - box.left, at.y + live.top - box.top, live.width, live.height) : live;
      // Sprite width inside the button (the badge centres a 34 px sprite in a 40 px box), mirrored when flipped.
      const spriteW = Math.round((SHEET.frameW * (drawerOpen ? 34 : SIZE)) / SHEET.frameH);
      const headX = r.left + r.width / 2 + (HEAD_X - 0.5) * spriteW * (flip ? -1 : 1);
      setPlace(placeBubble(r, b.offsetWidth, b.offsetHeight, area, size, headX));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(b);
    return () => ro.disconnect();
  }, [bubbleVisible, showBubble, at.x, at.y, mode, step, area, size, reaction, idleIndex, flip, drawerOpen]);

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
      {rect && tourStep && !gliding && !dragging && <TourPointer rect={rect} at={at} size={size} />}
      <div
        className={`ranger${drawerOpen ? " ranger-badge" : ""}${mode === "chat" && showBubble ? " ranger-chatting" : ""}${dragging ? " dragging" : ""}${gliding ? " gliding" : ""}`}
        // The container stays at the page origin (no transform), so his balloons can keep their own fixed positions;
        // only the inner mover below is translated.
        style={{ left: 0, top: 0, right: "auto", bottom: "auto", ["--glide-ms" as string]: `${glideMs.current}ms` } as CSSProperties}
      >
        {talking && !showBubble && (
          <div
            ref={bubbleRef}
            className={`ranger-bubble ranger-talk side-${place?.side ?? "above"}`}
            style={
              place
                ? ({ left: place.left, top: place.top, "--tail": `${place.tail}px` } as CSSProperties)
                : { left: 0, top: 0, visibility: "hidden" }
            }
            role="button"
            tabIndex={0}
            aria-label={`${reaction ?? IDLE_LINES[idleIndex].text} Click for the tour.`}
            aria-live={reaction ? "polite" : "off"}
            title={!reaction && IDLE_LINES[idleIndex].source ? `Source: ${IDLE_LINES[idleIndex].source}` : "Click for the tour"}
            onClick={startTour}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                startTour();
              }
            }}
          >
            <PixelTail dir={({ above: "down", below: "up", right: "left", left: "right" } as const)[place?.side ?? "above"]} />
            <p>{reaction ?? IDLE_LINES[idleIndex].text}</p>
          </div>
        )}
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
              <span className="ranger-name">{mode === "tour" ? steps[step].title : "Ranger Ah Boy"}</span>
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
              <button className="ranger-x" aria-label={mode === "tour" ? "Close the tour" : "Close guide"} onClick={close}>
                ×
              </button>
            </div>

            {mode === "tour" && (
              <>
                <p>{steps[step].text}</p>
                <div className="ranger-actions">
                  {step > 0 && (
                    <button className="ranger-btn ghost" onClick={() => goToStep(step - 1)}>
                      Back
                    </button>
                  )}
                  {step === steps.length - 1 && (
                    <>
                      <button
                        className="ranger-btn ghost"
                        onClick={() => {
                          finishTour();
                          openChat();
                        }}
                      >
                        Ask Me
                      </button>
                    </>
                  )}
                  <button className="ranger-btn" onClick={nextStep}>
                    {step < steps.length - 1 ? "Next" : "Done"}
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
                                Show {zoneName(s, subzones)}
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
          </div>
        )}

        <div className="ranger-mover" ref={moverRef} style={{ transform: `translate3d(${at.x}px, ${at.y}px, 0)` }}>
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
          aria-label={mode === "tour" ? "Ranger Ah Boy: next tour step. Drag to move him." : "Ranger Ah Boy: start the tour. Drag to move him."}
          title={mode === "tour" ? "Next step (drag to move)" : "Click for a tour (drag to move)"}
        >
          <RangerSprite frame={frame} flip={flip} size={drawerOpen ? 34 : SIZE} />
        </button>
        </div>
      </div>
    </>,
    document.body,
  );
}

/**
 * Bouncing arrow from Ranger Ah Boy to the highlighted box: it starts just outside him on the side facing the box and
 * points at the nearest point of the box. Hidden when he's already touching it.
 */
function TourPointer({ rect, at, size }: { rect: DOMRect; at: Point; size: number }) {
  const cx = at.x + size / 2;
  const cy = at.y + size / 2;
  const tx = Math.min(Math.max(cx, rect.left), rect.right);
  const ty = Math.min(Math.max(cy, rect.top), rect.bottom);
  const dx = tx - cx;
  const dy = ty - cy;
  const dist = Math.hypot(dx, dy);
  if (dist < size / 2 + 12) return null;
  const ux = dx / dist;
  const uy = dy / dist;
  const reach = Math.min(size / 2 + 12, dist - 22);
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  return (
    <div className="tour-pointer" aria-hidden="true" style={{ left: cx + ux * reach, top: cy + uy * reach, transform: `translate(-50%, -50%) rotate(${angle}deg)` }}>
      <svg width="26" height="16" viewBox="0 0 26 16" fill="none">
        <path d="M2 8h18M14 2l7 6-7 6" stroke="#0f172a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M2 8h18M14 2l7 6-7 6" stroke="#e3f26a" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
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
    let el: Element | null = null;
    let frame = 0;
    let last = "";
    setRect(null);
    const tick = () => {
      if (!el) {
        el = document.querySelector(selector);
        if (el) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
      if (!el || !el.isConnected) {
        // The target went away (e.g. the drawer was closed mid-tour): drop the highlight so it can't float over the map.
        el = null;
        last = "";
        setRect(null);
        frame = requestAnimationFrame(tick);
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) {
        // Hidden (e.g. the sidebar tucked away under a narrow window's open drawer): nothing to highlight.
        last = "";
        setRect(null);
        frame = requestAnimationFrame(tick);
        return;
      }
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
