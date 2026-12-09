/**
 * Ranger Ah Boy's question answering. Fixed rules, no language model: questions are matched to a square ID,
 * a deep dive, a planning area, a ranking or a "how does this work" topic, and answered only from the
 * app's data (squares.geojson, meta.json, deep_dives.json) and figures in docs/.
 */
import type { DeepDive, Meta, Square } from "./types";
import { degC, heatOver, pct, statusText, zoneName, type Subzones } from "./format";
import { CO2_SOURCE, actionLabel, co2PerYear, cooling } from "./impact";

export interface Answer {
  text: string;
  /** Squares to offer as "Show me" buttons. */
  picks?: Square[];
  /** Follow-up questions to offer as chips. */
  chips?: string[];
}

export interface QaData {
  squares: Square[];
  meta: Meta;
  deepDives: DeepDive[];
  /** Zone ID → neighbourhood name, so answers name places in words instead of grid codes. */
  subzones?: Subzones;
}

export const STARTER_CHIPS = [
  "Hottest squares",
  "How green is Tampines?",
  "Which area is least green?",
  "What does flagged mean?",
  "How is temperature estimated?",
];

const norm = (s: string) => s.toLowerCase().replace(/°/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
const has = (q: string, ...words: string[]) => words.some((w) => new RegExp(`\\b${w}\\b`).test(q));

const ALIASES: Record<string, string> = {
  cbd: "Downtown Core",
  "city centre": "Downtown Core",
  "city center": "Downtown Core",
  amk: "Ang Mo Kio",
  tpy: "Toa Payoh",
  "jurong island": "Western Islands",
  "pulau tekong": "North-Eastern Islands",
  tekong: "North-Eastern Islands",
  ubin: "North-Eastern Islands",
  "pulau ubin": "North-Eastern Islands",
  sentosa: "Southern Islands",
};

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

function howMany(q: string, fallback = 5): number {
  const digit = q.match(/\b(\d{1,2})\b/);
  const word = Object.keys(NUMBER_WORDS).find((w) => has(q, w));
  const n = digit ? Number(digit[1]) : word ? NUMBER_WORDS[word] : fallback;
  return Math.max(1, Math.min(10, n));
}

/** Squares fit for rankings: mainland, mostly land (same rule as the priority list). */
const rankable = (s: Square) => !s.offshore && s.land >= 0.5 && s.water < 50;

interface AreaStats {
  area: string;
  squares: Square[];
  flagged: number;
  green: number;
  tmax: number;
  canopy: number;
}

function areaStats(area: string, squares: Square[]): AreaStats {
  const sq = squares.filter((s) => s.area === area);
  const land = sq.reduce((t, s) => t + s.land, 0) || 1;
  const avg = (f: (s: Square) => number) => sq.reduce((t, s) => t + f(s) * s.land, 0) / land;
  return { area, squares: sq, flagged: sq.filter((s) => s.flagged).length, green: avg((s) => s.green), tmax: avg((s) => s.tmax), canopy: avg((s) => s.canopy) };
}

const squareLine = (s: Square, names?: Subzones) => `${zoneName(s, names)}: ${degC(s.tmax)}, ${pct(s.green)} green`;

type Metric = "hot" | "cool" | "green" | "leastGreen" | "canopy" | "footfall" | "cooling" | "flag";

function metricOf(q: string): Metric | null {
  const least = has(q, "least", "lowest", "worst", "fewest", "less", "poorest");
  if (has(q, "plant", "planting", "priority", "prioritise", "prioritize", "benefit", "first") || /where should|most cooling|biggest cooling/.test(q)) return "cooling";
  if (has(q, "coolest", "coldest", "cooler")) return "cool";
  if (has(q, "hottest", "hot", "hotter", "heat", "warmest", "warm", "temperature", "temp", "temperatures")) return least ? "cool" : "hot";
  if (has(q, "canopy", "tree", "trees", "shade", "shady")) return "canopy";
  if (has(q, "greenest", "green", "greenery", "greener", "vegetation", "leafy")) return least ? "leastGreen" : "green";
  if (has(q, "busiest", "busy", "footfall", "crowd", "crowds", "crowded", "commuters", "people", "traffic")) return "footfall";
  if (has(q, "cooling", "gain")) return "cooling";
  if (has(q, "flagged", "flag", "flags", "failing", "miss", "misses")) return "flag";
  return null;
}

/** Ranking titles take the count ("5 " or "") and noun so the phrase reads naturally: "5 hottest squares". */
const SQUARE_SORT: Record<Metric, { by: (s: Square) => number; title: (count: string, noun: string) => string; show: (s: Square) => string }> = {
  hot: { by: (s) => -s.tmax, title: (c, n) => `${c}hottest ${n}`, show: (s) => degC(s.tmax) },
  cool: { by: (s) => s.tmax, title: (c, n) => `${c}coolest ${n}`, show: (s) => degC(s.tmax) },
  green: { by: (s) => -s.green, title: (c, n) => `${c}greenest ${n}`, show: (s) => `${pct(s.green)} green` },
  leastGreen: { by: (s) => s.green, title: (c, n) => `${c}least green ${n}`, show: (s) => `${pct(s.green)} green` },
  canopy: { by: (s) => -s.canopy, title: (c, n) => `${c}${n} with the most tree shade`, show: (s) => `${pct(s.canopy)} tree shade` },
  footfall: { by: (s) => -s.foot_traffic, title: (c, n) => `${c}busiest ${n}`, show: (s) => `~${Math.round(s.foot_traffic).toLocaleString("en-SG")} commuters a day` },
  cooling: { by: (s) => s.cool_to_target, title: (c, n) => `${c}flagged ${n} where trees would cool most`, show: (s) => `${s.cool_to_target.toFixed(2)}°C` },
  flag: { by: (s) => -s.tmax, title: (c, n) => `${c}hottest flagged ${n}`, show: (s) => degC(s.tmax) },
};

function rankSquares(metric: Metric, n: number, squares: Square[], names: Subzones | undefined, within?: string): Answer {
  const pool = squares.filter((s) => rankable(s) && (!within || s.area === within) && (metric !== "flag" && metric !== "cooling" ? true : s.flagged));
  const { by, title, show } = SQUARE_SORT[metric];
  const top = [...pool].sort((a, b) => by(a) - by(b)).slice(0, n);
  if (!top.length) return { text: within ? `I couldn't find mainland squares in ${within} to rank.` : "I couldn't find squares to rank." };
  const where = within ? ` in ${within}` : "";
  const lines = top.map((s, i) => `${i + 1}. ${zoneName(s, names)}: ${show(s)}`).join("\n");
  const note = metric === "cooling" ? "\nCooling: how much cooler afternoons would get if the zone reached 50% green cover with trees." : "";
  const count = top.length === 1 ? "" : `${top.length} `;
  return { text: `The ${title(count, top.length === 1 ? "square" : "squares")}${where}:\n${lines}${note}`, picks: top.slice(0, 5) };
}

function rankAreas(metric: Metric, n: number, squares: Square[]): Answer {
  const areas = [...new Set(squares.filter(rankable).map((s) => s.area))]
    .map((a) => areaStats(a, squares.filter(rankable)))
    .filter((a) => a.squares.length >= 3);
  const key: Record<string, { by: (a: AreaStats) => number; title: string; show: (a: AreaStats) => string }> = {
    hot: { by: (a) => -a.tmax, title: "hottest planning areas", show: (a) => degC(a.tmax) },
    cool: { by: (a) => a.tmax, title: "coolest planning areas", show: (a) => degC(a.tmax) },
    green: { by: (a) => -a.green, title: "greenest planning areas", show: (a) => `${pct(a.green)} green` },
    leastGreen: { by: (a) => a.green, title: "least green planning areas", show: (a) => `${pct(a.green)} green` },
    canopy: { by: (a) => -a.canopy, title: "planning areas with the most tree shade", show: (a) => `${pct(a.canopy)} tree shade` },
    flag: { by: (a) => -a.flagged / a.squares.length, title: "planning areas with the largest share of flagged squares", show: (a) => `${a.flagged} of ${a.squares.length} squares` },
  };
  const k = key[metric] ?? key.hot;
  const top = areas.sort((a, b) => k.by(a) - k.by(b)).slice(0, n);
  const lines = top.map((a, i) => `${i + 1}. ${a.area}: ${k.show(a)}`).join("\n");
  return {
    text: `The ${k.title} (averaged over their mainland squares; areas with 3 or more):\n${lines}`,
    chips: top.slice(0, 2).map((a) => `Tell me about ${a.area}`),
  };
}

function aboutSquare(s: Square, meta: Meta, names?: Subzones): Answer {

  const top = s.recs[0];
  const t = meta.targets;
  return {
    text:
      `${zoneName(s, names)}: ${statusText(s).toLowerCase()}. ${pct(s.green)} green cover (goal ${t.greenery_pct_min}%), afternoon heat ${degC(s.tmax)}${heatOver(s) ? `, ${heatOver(s)}` : ` (goal ${t.tmax_mean_c_max}°C or cooler)`}, tree shade ${pct(s.canopy)}. ` +
      `Its trees capture about ${co2PerYear(s, s.canopy).toFixed(0)} tonnes of carbon a year.` +
      (top && s.flagged ? ` Best fix: ${actionLabel(s, top.option)} (${cooling(top.air)}).` : ""),
    picks: [s],
  };
}

function aboutArea(a: AreaStats, metric: Metric | null, q: string, data: QaData): Answer {
  const res = aboutAreaInner(a, metric, q, data);
  const dive = data.deepDives.find((d) => d.name.split(" (")[0] === a.area);
  if (dive) res.chips = [...(res.chips ?? []), `${a.area} deep dive`].slice(0, 3);
  return res;
}

function aboutAreaInner(a: AreaStats, metric: Metric | null, q: string, data: QaData): Answer {
  const n = a.squares.length;
  if (metric && metric !== "flag" && (has(q, "hottest", "coolest", "greenest", "busiest", "least", "most", "top", "which", "where", "best", "worst") || /\bsquares?\b/.test(q))) {
    return rankSquares(metric, howMany(q, 3), data.squares, data.subzones, a.area);
  }
  const hottest = [...a.squares].sort((x, y) => y.tmax - x.tmax)[0];
  const flaggedText = a.flagged === n && n > 1 ? `all ${n} are flagged` : a.flagged === 0 ? "none is flagged" : `${a.flagged} ${a.flagged === 1 ? "is" : "are"} flagged`;
  const line = `${a.area} has ${n} square${n === 1 ? "" : "s"} (by main planning area); ${flaggedText}.`;
  if (metric === "green" || metric === "leastGreen") return { text: `${a.area} averages ${pct(a.green)} green cover and ${pct(a.canopy)} tree shade across its zones (goal: 50% green cover). ${line}`, picks: [...a.squares].sort((x, y) => x.green - y.green).slice(0, 2), chips: [`Least green squares in ${a.area}`] };
  if (metric === "canopy") return { text: `${a.area} averages ${pct(a.canopy)} tree shade and ${pct(a.green)} green cover. ${line}`, picks: [...a.squares].sort((x, y) => x.canopy - y.canopy).slice(0, 2) };
  if (metric === "hot" || metric === "cool") return { text: `${a.area}'s zones average ${degC(a.tmax)} afternoon heat; the hottest is ${squareLine(hottest, data.subzones)}. ${line}`, picks: [hottest], chips: [`Hottest squares in ${a.area}`] };
  return {
    text: `${line} Averages: ${pct(a.green)} green cover, ${pct(a.canopy)} tree shade, ${degC(a.tmax)} afternoon heat. Hottest: ${squareLine(hottest, data.subzones)}.`,
    picks: [hottest],
    chips: [`Hottest squares in ${a.area}`, `How green is ${a.area}?`],
  };
}

interface Topic {
  match: (q: string) => boolean;
  answer: (d: QaData) => Answer;
}

const TOPICS: Topic[] = [
  {
    match: (q) => has(q, "flagged", "flag", "flags", "target", "targets", "goal", "goals"),
    answer: ({ meta }) => {
      const m = meta.mainland;
      return {
        text: `A square is flagged if it misses either target: green cover under ${meta.targets.greenery_pct_min}% or estimated afternoon heat above ${meta.targets.tmax_mean_c_max}°C. ${m.flagged_squares} of ${m.squares} mainland squares are flagged: ${m.flagged_greenery_only} for greenery only, ${m.flagged_temperature_only} for temperature only, ${m.flagged_both} for both.`,
        chips: ["Hottest squares", "Which area is least green?"],
      };
    },
  },
  {
    match: (q) => (has(q, "temperature", "temp", "hot", "heat", "daily high") && has(q, "how", "estimated", "estimate", "measured", "calculated", "accurate", "where")) || has(q, "landsat", "nea"),
    answer: () => ({
      text: "Afternoon heat is an estimate, not a measurement. It starts from NEA stations' 2023 mean daily maximum, spread across the island, then adds a local adjustment from satellite surface temperature: 0.35°C of air per 1°C of surface, calibrated on a One-North study, capped at ±3°C.",
      chips: ["How accurate is the cooling model?"],
    }),
  },
  {
    match: (q) => has(q, "morning", "night", "evening", "overnight", "time of day", "hour", "hourly", "slider", "8 am", "8 pm", "2 pm", "heat retention", "retain"),
    answer: () => ({
      text: "The time control at the top of the map starts in Live mode (the current hour in Singapore). Drag the slider, or tap 8 AM, 2 PM or 8 PM, to see any hour; tap Live to go back. 2 PM is our data. Early morning (5 to 7 AM) is about 3.5 to 4°C cooler. After sunset, concrete-heavy zones hold heat (only 1 to 1.8°C cooler) while green zones and Island Plan zones drop 3 to 4.2°C. Other hours are rule-based estimates, not measurements.",
    }),
  },
  {
    match: (q) => has(q, "wind", "breeze", "airflow", "air flow", "feels like", "ventilation"),
    answer: () => ({
      text: "Each zone gets a breeze rating from geography and building cover: Good Sea Breeze near the coast or open water (feels 0.8 to 1.2°C cooler), Moderate Breeze inland with room between buildings (0.3 to 0.6°C), and Blocked Airflow in dense inland zones (no relief, heat lingers). Street Trees or Open Ground Trees in a blocked zone open green corridors that ease it slightly. It's an estimate, not a wind measurement; see Feels Like in a zone's Everyday Citizen Impact.",
    }),
  },
  {
    match: (q) => has(q, "accurate", "accuracy", "error", "reliable", "model", "ai", "machine learning", "lightgbm"),
    answer: () => ({
      text: "The cooling model (LightGBM) predicts each square's surface temperature with a mean error of 0.98°C (R² 0.86) when tested on 4 × 4 km blocks it never saw. The tree canopy model explains 69% of the variation per 10 m pixel (R² 0.69).",
    }),
  },
  {
    match: (q) => has(q, "canopy") && has(q, "how", "measured", "calculated", "what"),
    answer: ({ meta }) => ({ text: `Tree shade % is the ${meta.sources.tree_canopy.charAt(0).toLowerCase()}${meta.sources.tree_canopy.slice(1)}. It counts tree cover only, not grass.` }),
  },
  {
    match: (q) => has(q, "greenery", "green") && has(q, "how", "measured", "calculated", "counted", "what counts"),
    answer: ({ meta }) => ({ text: `Green cover is the share of each square's land that's green in satellite images: ${meta.sources.greenery}. Water stays in the land area, so reservoirs lower a square's green cover %. Green walls can't be seen from above.` }),
  },
  {
    match: (q) => has(q, "co2", "carbon", "sequestration", "sequestered", "emissions"),
    answer: () => ({ text: `${CO2_SOURCE} Carbon gains from urban trees are small; the main benefit we track is cooling.` }),
  },
  {
    match: (q) => has(q, "footfall", "foot traffic", "exposure", "crowd exposure"),
    answer: () => ({ text: "Crowd exposure is how many people pass through a zone, from bus and MRT taps per weekday (LTA). No public pedestrian counts exist, so it stands in for people on foot. Zones with a stop or station are split into thirds: Quiet, Busy and Very busy; zones with none count as Quiet." }),
  },
  {
    match: (q) => has(q, "recommendation", "recommendations", "intervention", "interventions", "simulate", "simulation", "rooftop", "street trees", "what can", "fix", "options"),
    answer: () => ({ text: "For each square we rank Street Trees, Open Ground Trees and Rooftop Gardens by estimated cooling from the cooling model. Open a zone and tick actions in the checklist to see green cover, afternoon heat and carbon captured update together; the plan card turns green once it meets a target. AI Auto-Optimize ticks the least-effort combination for you. Green walls count towards greenery but can't be estimated from satellites." }),
  },
  {
    match: (q) => has(q, "offshore", "island", "islands"),
    answer: () => ({ text: "Offshore islands (Western Islands and North-Eastern Islands, including Jurong Island and Pulau Tekong) are shown and flagged like any square, but left out of the priority list and deep dives." }),
  },
  {
    match: (q) => has(q, "water", "reservoir", "reservoirs"),
    answer: () => ({ text: "Water stays in each square's land area, so reservoirs and rivers lower green cover %. The Zone Data & Simulator tab shows water % so a low score caused by a reservoir is explained." }),
  },
  {
    match: (q) => has(q, "live", "right now", "now", "today", "wbgt"),
    answer: () => ({ text: "Open any zone and its Zone Data & Simulator tab shows live air temperature, feels-like heat (NEA's heat stress reading) and humidity from the nearest NEA station. Flags use the long-term baseline, not live readings." }),
  },
  {
    match: (q) => has(q, "blueprint", "ai action plan", "action plan"),
    answer: () => ({ text: "The AI Action Plan in each zone's Action Plan tab is a 3-point plan built with fixed rules from the zone's roads, roof area, building heights and foot traffic, ranked with the cooling model's estimates. No chatbot is involved." }),
  },
  {
    match: (q) => has(q, "data", "source", "sources", "date", "dates", "when", "updated"),
    answer: ({ meta }) => {
      const d = meta.data_dates;
      return { text: `Satellite imagery ${d.satellite}; NEA air temperature ${d.air_temperature_year}, humidity ${d.humidity_year}; LTA passenger volumes ${d.passenger_month}; traffic snapshot ${d.traffic_snapshot.slice(0, 10)}.` };
    },
  },
  {
    match: (q) => has(q, "this app", "this map", "what is this", "urbanlens", "who", "about", "purpose", "why"),
    answer: ({ meta }) => ({
      text: `UrbanLens splits Singapore into 1 km² zones and flags the ones that miss our targets (at least ${meta.targets.greenery_pct_min}% green cover, afternoon heat of ${meta.targets.tmax_mean_c_max}°C or cooler), to show where greening would cool the city most. Built for HackRift.`,
      chips: STARTER_CHIPS.slice(0, 3),
    }),
  },
];

const HELP: Answer = {
  text: "I answer from this map's data. Try asking about a town (\"How green is Bedok?\"), a ranking (\"Top 5 hottest squares\"), or how something works (\"What does flagged mean?\").",
  chips: STARTER_CHIPS,
};

export function answer(question: string, data: QaData): Answer {
  const q = norm(question);
  if (!q) return HELP;
  if (has(q, "hi", "hello", "hey", "help", "what can you do")) return HELP;
  const { squares, meta, deepDives } = data;

  // 1. A square ID, e.g. "E29-N30".
  const id = question.match(/\bE(\d{1,2})\s*-?\s*N(\d{1,2})\b/i);
  if (id) {
    const s = squares.find((x) => x.id === `E${Number(id[1])}-N${Number(id[2])}`);
    return s ? aboutSquare(s, meta, data.subzones) : { text: "I couldn't find that square. Try a town name instead, like Bedok or Tampines." };
  }

  // 2. A deep dive by name (some, like Tanjong Pagar, aren't planning areas).
  const areaSet = new Set(squares.map((s) => norm(s.area)));
  const askedDive = has(q, "deep dive", "deep dives", "dive");
  const dive = deepDives.find((d) => {
    const short = norm(d.name.split(" (")[0]);
    return q.includes(short) && (askedDive || !areaSet.has(short));
  });
  if (dive) {
    const s = squares.find((x) => x.id === dive.focus);
    return {
      text: `${dive.name}: now ${dive.square.greenery_pct.toFixed(0)}% green and ${degC(dive.square.tmax_est_c)}. With all options: ${dive.all_options.greenery_after_pct.toFixed(0)}% and ${degC(dive.all_options.tmax_after_c)}. ${dive.verdict}`,
      picks: s ? [s] : undefined,
    };
  }

  const metric = metricOf(q);

  // 3. "How is X measured / what does X mean" questions.
  const conceptual = has(q, "how", "what", "why", "does", "mean", "means", "explain", "is the", "are the") && !has(q, "hottest", "coolest", "greenest", "busiest", "top", "which");
  const areaNames = [...new Set(squares.map((s) => s.area))].sort((a, b) => b.length - a.length);
  const alias = Object.keys(ALIASES).find((k) => q.includes(k));
  const area = areaNames.find((a) => new RegExp(`\\b${norm(a)}\\b`).test(q)) ?? (alias ? ALIASES[alias] : undefined);
  if (conceptual && !area) {
    const topic = TOPICS.find((t) => t.match(q));
    if (topic) return topic.answer(data);
  }

  // 4. A planning area.
  if (area) return aboutArea(areaStats(area, squares), metric, q, data);
  if (has(q, "jurong")) return { text: "Jurong is split into Jurong East and Jurong West. Which one?", chips: ["Tell me about Jurong West", "Tell me about Jurong East"] };

  // 5. Island-wide rankings.
  if (metric) {
    const areaLevel = has(q, "area", "areas", "town", "towns", "neighbourhood", "neighbourhoods", "neighborhood", "estate", "estates", "district", "districts");
    if (has(q, "how many", "count", "number of") && metric === "flag") return TOPICS[0].answer(data);
    return areaLevel ? rankAreas(metric, howMany(q, 5), squares) : rankSquares(metric, howMany(q, 5), squares, data.subzones);
  }

  // 6. Island-wide numbers.
  if (has(q, "island", "singapore", "overall", "average", "total")) {
    return { text: `Island-wide green cover is ${meta.island.greenery_pct}% (all ${squares.length} squares, water included) and the estimated mean daily high is ${degC(meta.island.tmax_est_c)}. ${meta.mainland.flagged_squares} of ${meta.mainland.squares} mainland squares are flagged.` };
  }

  const topic = TOPICS.find((t) => t.match(q));
  if (topic) return topic.answer(data);

  return { text: "Sorry, I don't know that one. I only answer from this map's data.", chips: STARTER_CHIPS };
}
