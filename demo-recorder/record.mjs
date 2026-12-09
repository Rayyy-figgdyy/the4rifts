// Records the UrbanLens walkthrough against the live site (real basemap and fonts).
// Run by .github/workflows/record-demo.yml; writes out/urbanlens-demo.webm.
import { chromium } from "playwright";
import { mkdirSync, readdirSync, renameSync } from "node:fs";

const URL = process.env.DEMO_URL || "https://rayyy-figgdyy.github.io/the4rifts/";
mkdirSync("out", { recursive: true });
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: "out/raw", size: { width: 1280, height: 800 } },
  acceptDownloads: true,
  timezoneId: "Asia/Singapore",
});
let failed = null;
const log = [];
try {
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  const t0 = Date.now();
  const mark = (s) => log.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
  const W = (ms) => p.waitForTimeout(ms);

  // Title card covers the page while it loads.
  await p.addInitScript(() => {
    const add = () => {
      if (document.getElementById('demo-title')) return;
      const t = document.createElement('div');
      t.id = 'demo-title';
      t.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#f8fafc;display:grid;place-items:center;transition:opacity .8s;font-family:Inter,system-ui,sans-serif;text-align:center;color:#0f172a';
      t.innerHTML = '<div><img src="urbanlens-logo.jpg" style="width:560px;max-width:80vw;margin:-40px auto -50px;display:block;clip-path:inset(25% 6% 26% 6%)"><div style="font-size:22px;font-weight:600;margin-top:4px">A 3-minute walkthrough</div><div style="font-size:15px;color:#475569;margin-top:8px">AI-driven greenery, heat and carbon intelligence for a cooler, greener Singapore</div></div>';
      document.documentElement.appendChild(t);
    };
    if (document.documentElement) add(); else document.addEventListener('DOMContentLoaded', add);
  });
  await p.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await p.evaluate(() => sessionStorage.clear());

  // Caption bar and a visible cursor (the recording has no system cursor).
  await p.evaluate(() => {
    const cap = document.createElement('div');
    cap.id = 'demo-cap';
    cap.style.cssText = 'position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:2147483645;pointer-events:none;max-width:760px;padding:10px 20px;border-radius:999px;background:rgba(15,23,42,.88);color:#fff;font:600 15px/1.35 Inter,system-ui,sans-serif;text-align:center;box-shadow:0 8px 24px rgba(15,23,42,.3);opacity:0;transition:opacity .35s';
    document.body.appendChild(cap);
    const cur = document.createElement('div');
    cur.id = 'demo-cursor';
    cur.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:rgba(239,68,68,.85);border:2px solid #fff;box-shadow:0 1px 6px rgba(0,0,0,.35);transition:transform .12s';
    document.body.appendChild(cur);
    document.addEventListener('mousemove', (e) => { cur.style.left = e.clientX + 'px'; cur.style.top = e.clientY + 'px'; }, true);
    document.addEventListener('mousedown', () => { cur.style.transform = 'scale(0.7)'; }, true);
    document.addEventListener('mouseup', () => { cur.style.transform = 'scale(1)'; }, true);
  });
  const cap = (text) => p.evaluate((t) => { const c = document.getElementById('demo-cap'); if (!t) { c.style.opacity = '0'; return; } c.textContent = t; c.style.opacity = '1'; }, text);
  let mx = 640, my = 400;
  const moveTo = async (x, y, steps = 18) => { await p.mouse.move(x, y, { steps }); mx = x; my = y; };
  const centre = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }; };
  const go = async (loc, pause = 250) => { await loc.scrollIntoViewIfNeeded().catch(() => {}); const c = await centre(loc); await moveTo(c.x, c.y); await W(pause); await p.mouse.click(c.x, c.y); };
  const drawerScroll = (sel) => p.evaluate((s) => { const d = document.querySelector('.details'); const el = s ? document.querySelector(s) : null; if (!d) return; if (el) d.scrollTo({ top: el.offsetTop - 170, behavior: 'smooth' }); else d.scrollTo({ top: 0, behavior: 'smooth' }); }, sel);
  const sideScroll = (sel) => p.evaluate((s) => { const d = document.querySelector('.sidebar'); const el = s ? document.querySelector(s) : null; if (!d) return; d.scrollTo({ top: el ? el.offsetTop - 120 : 0, behavior: 'smooth' }); }, sel);
  const slideTo = async (h) => {
    const s = p.locator('.hour-slider input'); const b = await s.boundingBox();
    const x = b.x + 8 + ((b.width - 16) * h) / 23;
    const cur = Number(await s.inputValue()); const cx = b.x + 8 + ((b.width - 16) * cur) / 23;
    await moveTo(cx, b.y + b.height / 2, 10); await p.mouse.down(); await moveTo(x, b.y + b.height / 2, 24); await p.mouse.up();
    if (Number(await s.inputValue()) !== h) await s.fill(String(h));
  };
  const tick = async (loc) => {
    await p.evaluate((el) => { const d = el.closest('.details'); d.scrollTop += el.getBoundingClientRect().top - d.getBoundingClientRect().top - 230; }, await loc.elementHandle());
    await W(250);
    const c = await centre(loc);
    await moveTo(c.x, c.y); await W(150);
    const ok = await p.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return !!(e && e.closest('.rec-row')); }, { x: c.x, y: c.y });
    if (ok) await p.mouse.click(c.x, c.y); else await loc.click({ force: true });
  };
  const next = () => go(p.locator('.ranger-actions .ranger-btn:not(.ghost)'));

  // ---------------------------------------------------------------- 1. Title, then the map
  await W(5000);
  // Pin the 2 PM baseline (the data's own afternoon heat) so the demo doesn't depend on the hour it's recorded at.
  await p.locator('.hour-slider input').fill('14').catch(() => {});
  await W(2000);
  await p.evaluate(() => { const t = document.getElementById('demo-title'); t.style.opacity = '0'; setTimeout(() => t.remove(), 900); });
  mark('title');
  await W(900);
  await cap('Singapore split into 1 km² zones, coloured by whether each meets 50% green cover and ≤32°C afternoon heat');
  await W(3500);

  // ---------------------------------------------------------------- 2. Ranger Ah Boy's tour
  await cap('Ranger Ah Boy, our guide, opens with a 4-step tour and runs beside each part he explains');
  await W(3200);
  await next(); await W(3000);
  await cap('He glides to each highlighted box and points at it');
  await next(); await W(3200);
  await next(); await W(3200);
  mark('tour');

  // ---------------------------------------------------------------- 3. Chat
  await cap('Ask him anything: answers come from UrbanLens data (fixed rules, no chatbot)');
  await go(p.locator('.ranger-actions .ranger-btn.ghost', { hasText: 'Ask Me' }));
  await W(900);
  const input = p.locator('.ranger-ask input');
  await go(input, 100);
  await input.pressSequentially('How green is Tampines?', { delay: 45 });
  await W(300);
  await go(p.locator('.ranger-ask button[type=submit]'));
  await W(3600);
  await go(p.locator('.ranger-x').first());
  await W(500);
  await go(p.locator('.details .close'));
  await W(900);
  mark('chat');

  // ---------------------------------------------------------------- 4. Map views, hover, satellite
  await cap('Four map views: Needs Action, Green Cover, Afternoon Heat and Tree Shade');
  for (const v of ['Green Cover', 'Afternoon Heat', 'Tree Shade', 'Needs Action']) { await go(p.getByRole('radio', { name: v, exact: true })); await W(1300); }
  await cap('Hover any zone for a quick read-out');
  for (const [x, y] of [[700, 380], [760, 360], [820, 330], [880, 300]]) { await moveTo(x, y, 14); await W(600); }
  await W(800);
  await cap('A cloud-free satellite photo can sit under the grid');
  await go(p.getByText('Show satellite photo')); await W(2400);
  await go(p.getByText('Show satellite photo')); await W(600);
  mark('views');

  // ---------------------------------------------------------------- 5. Time of day
  await cap('Live mode follows the hour in Singapore; scrub the slider to see any hour of the day');
  await slideTo(6); await W(1700);
  await cap('After sunset, concrete-heavy zones hold heat while green zones cool down faster');
  await slideTo(20); await W(2200);
  await slideTo(14); await W(900);
  mark('time');

  // ---------------------------------------------------------------- 6. Priority squares
  await sideScroll('[data-tour="priority"]');
  await cap('Priority Squares: the most urgent zone in each town, sorted four ways');
  await W(900);
  for (const s of ['Least Green', 'Most Cooling from Trees', 'Most Commuters', 'Hottest']) { await go(p.locator('.segmented.small-buttons button', { hasText: s })); await W(1100); }
  await cap('Filter by region or town and the map frames it');
  const sel = p.locator('.area-select');
  await go(sel, 150); await p.keyboard.press('Escape');
  await sel.selectOption({ label: 'Tampines' }); await W(2200);
  await sel.selectOption({ value: 'all' }); await W(1500);
  mark('priority');

  // ---------------------------------------------------------------- 7. A zone's Action Plan
  await cap('Open a hotspot: its Action Plan says how it is doing against both goals');
  await go(p.locator('ol.priority li button', { hasText: 'Jurong West' }).first());
  await W(3000);
  await cap('AI Auto-Optimize picks the least-effort actions that reach the goals, and explains why');
  await go(p.locator('.optimize-btn')); await W(3600);
  await cap('Tick or untick actions: heat, green cover and carbon update live');
  await drawerScroll('.rec-rows'); await W(900);
  const street = p.locator('.rec-row', { hasText: 'Street Trees' }).locator('input');
  await tick(street); await W(1500); await tick(street); await W(1200);
  await cap('Everyday Citizen Impact: walkway shade, Feels Like with the breeze, and walk comfort');
  await drawerScroll('section.citizen'); await W(3400);
  mark('zone');

  // Ranger cheers when ticks make the walk comfortable (at 8 PM for this zone).
  await cap('At 8 PM, adding trees makes the walk comfortable, and Ranger Ah Boy cheers');
  await slideTo(20); await W(700);
  const boxes = p.locator('.rec-row input');
  await drawerScroll('.rec-rows'); await W(600);
  const n = await boxes.count();
  for (let i = 0; i < n; i++) if (await boxes.nth(i).isChecked()) { await tick(boxes.nth(i)); await W(250); }
  await W(500);
  for (let i = 0; i < n; i++) if (!(await boxes.nth(i).isChecked())) { await tick(boxes.nth(i)); await W(250); }
  await W(3000);
  await slideTo(14); await W(800);
  mark('cheer');

  // ---------------------------------------------------------------- 8. AI Action Plan modal
  await cap('Create AI Action Plan: review before and after, the actions and who benefits, then confirm');
  await go(p.locator('.blueprint-btn')); await W(4200);
  await go(p.locator('.ai-confirm')); await W(1200);
  await cap('Confirmed: the zone joins your Island Plan and the map shows the impact');
  await W(2600);
  mark('ai plan');

  // ---------------------------------------------------------------- 9. Zone Data & Simulator
  await cap('Zone Data & Simulator: what if we add more greenery?');
  await go(p.getByRole('tab', { name: 'Zone Data & Simulator' })); await W(900);
  const sl = p.locator('.slider input');
  if (await sl.count()) { const b = await sl.boundingBox(); await moveTo(b.x + 10, b.y + b.height / 2); await p.mouse.down(); await moveTo(b.x + b.width * 0.85, b.y + b.height / 2, 30); await p.mouse.up(); }
  await W(1800);
  await cap('What each action adds, and where this zone moves on Greenery vs. Heat');
  await drawerScroll('.chart'); await W(2600);
  await drawerScroll('.scatter'); await W(2400);
  await cap('Clean one-line conditions; every source sits in one collapsed accordion');
  await drawerScroll('table.facts-clean'); await W(2000);
  await drawerScroll('details.sources-accordion'); await W(600);
  await go(p.locator('details.sources-accordion summary')); await W(2400);
  await go(p.getByRole('tab', { name: 'Action Plan' })); await W(400);
  mark('data tab');

  // ---------------------------------------------------------------- 10. Before / After, island-wide
  await go(p.locator('.details .close')); await W(900);
  await cap('Before / After compares today with your simulated Singapore');
  await go(p.locator('.sim-combo .sim-toggle button', { hasText: 'Before' })); await W(1600);
  await go(p.locator('.sim-combo .sim-toggle button', { hasText: 'After' })); await W(1300);
  await sideScroll(null); await W(500);
  await cap('Simulate all 346 flagged zones at once: 168 would meet both goals');
  await go(p.locator('.mini-btn', { hasText: 'Simulate All' })); await W(3200);
  mark('before after');

  // ---------------------------------------------------------------- 11. Island Plan Summary
  await cap('Island Plan Summary: island-wide cooling, greenery and carbon, zone by zone');
  await go(p.locator('.view-plan-btn')); await W(3400);
  await p.evaluate(() => document.querySelector('.ip-modal').scrollTo({ top: 260, behavior: 'smooth' })); await W(1800);
  await cap('Download a plain-text brief, or Locate any zone on the map');
  await go(p.getByRole('button', { name: 'Download Brief' })); await W(1300);
  await p.evaluate(() => document.querySelector('.ip-modal').scrollTo({ top: 0, behavior: 'smooth' })); await W(500);
  await go(p.locator('.ip-row').first().getByRole('button', { name: /^Locate/ })); await W(2600);
  await go(p.locator('.details .close')); await W(500);
  await go(p.locator('.reset-view')); await W(1500);
  mark('island plan');

  // ---------------------------------------------------------------- 12. End card
  await cap(null);
  await p.evaluate(() => {
    const t = document.createElement('div');
    t.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:rgba(248,250,252,.96);display:grid;place-items:center;opacity:0;transition:opacity .8s;font-family:Inter,system-ui,sans-serif;text-align:center;color:#0f172a';
    t.innerHTML = '<div><img src="urbanlens-logo.jpg" style="width:520px;max-width:80vw;margin:-40px auto -50px;display:block;clip-path:inset(25% 6% 26% 6%)"><div style="font-size:20px;font-weight:600;margin-top:6px">Find the hottest, least green zones. Plan the fix. See the impact.</div><div style="font-size:15px;color:#475569;margin-top:10px">rayyy-figgdyy.github.io/the4rifts</div></div>';
    document.body.appendChild(t);
    requestAnimationFrame(() => (t.style.opacity = '1'));
  });
  await W(4200);
  mark('end');
} catch (err) {
  failed = err;
  console.error("Walkthrough step failed:", err);
} finally {
  await ctx.close();
  await browser.close();
}
const raw = readdirSync("out/raw").filter((f) => f.endsWith(".webm"));
renameSync(`out/raw/${raw[0]}`, "out/urbanlens-demo.webm");
console.log(log.join("\n"));
if (failed) process.exit(1);
