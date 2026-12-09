// Records the UrbanLens pitch walkthrough against the live site (real basemap and fonts).
// Each scene lasts at least as long as its voiceover line (out/vo/segments.json, from tts.py). Scene start times
// (ms from the start of the recording) go to out/scenes.json so mux.sh can lay the voice track in sync.
// Run by .github/workflows/record-demo.yml; writes out/urbanlens-demo.webm.
import { chromium } from "playwright";
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

const URL = process.env.DEMO_URL || "https://rayyy-figgdyy.github.io/the4rifts/";
const segments = Object.fromEntries(JSON.parse(readFileSync("out/vo/segments.json", "utf8")).map((s) => [s.id, s.seconds]));
mkdirSync("out", { recursive: true });

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: "out/raw", size: { width: 1280, height: 800 } },
  acceptDownloads: true,
  timezoneId: "Asia/Singapore",
});
const scenes = [];
let failed = null;
try {
  const p = await ctx.newPage();
  const t0 = Date.now(); // the recording starts with the page
  p.setDefaultTimeout(10000);
  const W = (ms) => p.waitForTimeout(ms);
  const now = () => Date.now() - t0;

  // The first-visit tour would open on its own under the title card; mark it as seen so it only appears in the
  // scene that shows it.
  await p.addInitScript(() => { try { sessionStorage.setItem("urbanlens.tourDone", "1"); } catch {} });
  // Title card (covers the page while the map and tiles load).
  await p.addInitScript(() => {
    const add = () => {
      if (document.getElementById("demo-title")) return;
      const t = document.createElement("div");
      t.id = "demo-title";
      t.style.cssText = "position:fixed;inset:0;z-index:2147483646;background:#f8fafc;display:grid;place-items:center;transition:opacity .8s;font-family:Inter,system-ui,sans-serif;text-align:center;color:#0f172a";
      t.innerHTML = '<div><img src="urbanlens-logo.jpg" style="width:560px;max-width:80vw;margin:-40px auto -50px;display:block;clip-path:inset(25% 6% 26% 6%)"><div style="font-size:16px;color:#475569;margin-top:10px">AI-driven greenery, heat and carbon intelligence for a cooler, greener Singapore</div></div>';
      document.documentElement.appendChild(t);
    };
    if (document.documentElement) add();
    else document.addEventListener("DOMContentLoaded", add);
  });
  await p.goto(URL, { waitUntil: "load", timeout: 60000 });

  // Chapter captions (so it also works muted) and a visible cursor.
  await p.evaluate(() => {
    const cap = document.createElement("div");
    cap.id = "demo-cap";
    cap.style.cssText = "position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:2147483645;pointer-events:none;max-width:780px;padding:9px 20px 11px;border-radius:22px;background:rgba(15,23,42,.88);color:#fff;font:600 15px/1.4 Inter,system-ui,sans-serif;text-align:center;box-shadow:0 8px 24px rgba(15,23,42,.3);opacity:0;transition:opacity .35s";
    document.body.appendChild(cap);
    const cur = document.createElement("div");
    cur.style.cssText = "position:fixed;left:-40px;top:-40px;z-index:2147483647;pointer-events:none;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:rgba(239,68,68,.85);border:2px solid #fff;box-shadow:0 1px 6px rgba(0,0,0,.35);transition:transform .12s";
    document.body.appendChild(cur);
    document.addEventListener("mousemove", (e) => { cur.style.left = e.clientX + "px"; cur.style.top = e.clientY + "px"; }, true);
    document.addEventListener("mousedown", () => (cur.style.transform = "scale(0.7)"), true);
    document.addEventListener("mouseup", () => (cur.style.transform = "scale(1)"), true);
  });
  const cap = (tag, text) =>
    p.evaluate(([tag, text]) => {
      const c = document.getElementById("demo-cap");
      if (!text) return void (c.style.opacity = "0");
      c.innerHTML = (tag ? `<div style="font-size:11px;letter-spacing:.12em;color:#86efac;margin-bottom:2px">${tag}</div>` : "") + text;
      c.style.opacity = "1";
    }, [tag, text]);
  const moveTo = (x, y, steps = 18) => p.mouse.move(x, y, { steps });
  const centre = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const go = async (loc, pause = 220) => { await loc.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {}); const c = await centre(loc); await moveTo(c.x, c.y); await W(pause); await p.mouse.click(c.x, c.y); };
  const drawerScroll = (sel) => p.evaluate((s) => { const d = document.querySelector(".details"); const el = document.querySelector(s); if (d && el) d.scrollTo({ top: el.offsetTop - 170, behavior: "smooth" }); }, sel);
  const sideScroll = (sel) => p.evaluate((s) => { const d = document.querySelector(".sidebar"); const el = s ? document.querySelector(s) : null; if (d) d.scrollTo({ top: el ? el.offsetTop - 120 : 0, behavior: "smooth" }); }, sel);
  const slideTo = async (h) => {
    const s = p.locator(".hour-slider input"); const b = await s.boundingBox();
    const at = (v) => b.x + 8 + ((b.width - 16) * v) / 23;
    await moveTo(at(Number(await s.inputValue())), b.y + b.height / 2, 10); await p.mouse.down();
    await moveTo(at(h), b.y + b.height / 2, 24); await p.mouse.up();
    if (Number(await s.inputValue()) !== h) await s.fill(String(h));
  };
  const tick = async (loc) => {
    await p.evaluate((el) => { const d = el.closest(".details"); d.scrollTop += el.getBoundingClientRect().top - d.getBoundingClientRect().top - 230; }, await loc.elementHandle());
    await W(250);
    const c = await centre(loc);
    await moveTo(c.x, c.y); await W(150);
    const ok = await p.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".rec-row"), c);
    if (ok) await p.mouse.click(c.x, c.y); else await loc.click({ force: true });
  };
  // A scene: note its start, run its actions, then hold until its voiceover line has finished.
  const scene = async (id, actions) => {
    const start = now();
    scenes.push({ id, start });
    await actions();
    const end = start + (segments[id] ?? 0) * 1000 + 300;
    if (now() < end) await W(end - now());
    console.log(`${(start / 1000).toFixed(1)}s ${id} (voice ${segments[id]}s, scene ${((now() - start) / 1000).toFixed(1)}s)`);
  };

  // Set-up under the title card: let tiles load, close the first-visit tour, pin the 2 PM baseline.
  await W(3000);
  await p.locator(".hour-slider input").fill("14").catch(() => {});
  await W(500);

  await scene("hook", async () => {
    await W(4200);
    await p.evaluate(() => { const t = document.getElementById("demo-title"); t.style.opacity = "0"; setTimeout(() => t.remove(), 900); });
    await W(900);
    await cap("THE PROBLEM", "Singapore is warming about twice as fast as the global average");
    for (const [x, y] of [[700, 380], [780, 350], [860, 320], [940, 300]]) { await moveTo(x, y, 20); await W(900); }
  });

  await scene("who", async () => {
    await cap("WHO IT HELPS", "Commuters, students and elderly residents, and the planners deciding where trees go");
    await sideScroll('[data-tour="priority"]'); await W(900);
    await go(p.locator(".segmented.small-buttons button", { hasText: "Most Commuters" })); await W(4500);
    await go(p.locator(".segmented.small-buttons button", { hasText: "Hottest" })); await W(1500);
    await sideScroll(null);
  });

  await scene("what", async () => {
    await cap("WHAT URBANLENS DOES", "441 of 763 mainland 1 km² zones miss a goal: ≥50% green cover or ≤32°C afternoons");
    await moveTo(110, 225, 20); await W(1500);
    for (const v of ["Green Cover", "Afternoon Heat", "Needs Action"]) { await go(p.getByRole("radio", { name: v, exact: true })); await W(2200); }
  });

  await scene("ai", async () => {
    await cap("WHAT THE AI DOES", "Measures green cover and tree shade from satellite images, and predicts heat (within ~1°C)");
    await sideScroll('[data-tour="priority"]'); await W(500);
    await go(p.getByText("Show satellite photo")); await W(3000);
    await go(p.getByText("Show satellite photo")); await W(500);
    await sideScroll(null); await W(600);
    await go(p.getByRole("radio", { name: "Tree Shade", exact: true })); await W(2800);
    await go(p.getByRole("radio", { name: "Afternoon Heat", exact: true })); await W(2800);
    await go(p.getByRole("radio", { name: "Needs Action", exact: true })); await W(600);
  });

  await scene("demo", async () => {
    await cap("THE WORKING PROTOTYPE", "AI Auto-Optimize picks the least-effort plan for each zone, and says why");
    await sideScroll('[data-tour="priority"]'); await W(500);
    await go(p.locator("ol.priority li button", { hasText: "Jurong West" }).first()); await W(2200);
    await go(p.locator(".optimize-btn")); await W(2600);
    const street = p.locator(".rec-row", { hasText: "Street Trees" }).locator("input");
    await tick(street); await W(1300); await tick(street); await W(900);
    await drawerScroll("section.citizen"); await W(2200);
    await cap("THE WORKING PROTOTYPE", "Review the AI Action Plan, confirm it, and the zone joins your Island Plan");
    await go(p.locator(".blueprint-btn")); await W(3200);
    await go(p.locator(".ai-confirm")); await W(1200);
  });

  await scene("extras", async () => {
    await cap("WHY IT'S WORTH USING", "See heat at any hour · Ranger Ah Boy guides first-time users");
    await slideTo(20); await W(1800);
    await slideTo(14); await W(400);
    await go(p.locator("button.reset-view")); await W(1000); // whole island again, zone cleared
    await go(p.locator(".ranger-mascot"), 120); await W(2400);
    await go(p.locator(".ranger-actions .ranger-btn:not(.ghost)")); await W(2400);
    await go(p.locator(".ranger-x").first()); await W(300);
  });

  await scene("impact", async () => {
    await cap("EXPECTED IMPACT (MODEL ESTIMATE)", "All 346 flagged zones: 168 meet both goals · 43,360 t CO₂ captured a year");
    await sideScroll(null); await W(400);
    await go(p.locator(".mini-btn", { hasText: "Simulate All" })); await W(2600);
    await go(p.locator(".sim-combo .sim-toggle button", { hasText: "Before" })); await W(1800);
    await go(p.locator(".sim-combo .sim-toggle button", { hasText: "After" })); await W(1400);
    await go(p.locator(".view-plan-btn")); await W(3200);
    await p.evaluate(() => document.querySelector(".ip-modal").scrollTo({ top: 240, behavior: "smooth" })); await W(2200);
    await go(p.locator(".ip-modal .ai-confirm")); await W(300);
  });

  await scene("close", async () => {
    await cap(null, null);
    await p.evaluate(() => {
      const t = document.createElement("div");
      t.style.cssText = "position:fixed;inset:0;z-index:2147483646;background:rgba(248,250,252,.97);display:grid;place-items:center;opacity:0;transition:opacity .8s;font-family:Inter,system-ui,sans-serif;text-align:center;color:#0f172a";
      t.innerHTML = '<div><img src="urbanlens-logo.jpg" style="width:520px;max-width:80vw;margin:-40px auto -50px;display:block;clip-path:inset(25% 6% 26% 6%)"><div style="font-size:21px;font-weight:700;margin-top:6px">Find the hot spots. Plan the fix. See the difference.</div><div style="font-size:15px;color:#475569;margin-top:10px">rayyy-figgdyy.github.io/the4rifts</div></div>';
      document.body.appendChild(t);
      requestAnimationFrame(() => (t.style.opacity = "1"));
    });
    await W(1200);
  });
  await W(1500);
} catch (err) {
  failed = err;
  console.error("Walkthrough step failed:", err);
} finally {
  await ctx.close();
  await browser.close();
}
writeFileSync("out/scenes.json", JSON.stringify(scenes, null, 1));
const raw = readdirSync("out/raw").filter((f) => f.endsWith(".webm"));
renameSync(`out/raw/${raw[0]}`, "out/urbanlens-demo.webm");
if (failed) process.exit(1);
