"""Build an editable PowerPoint version of the pitch deck (same content and layout as deck.html).

Coordinates are in the HTML's 1920 x 1080 pixels; 1 px = 6350 EMU and fonts are px / 2 points.
"""
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Emu, Pt

IMG = "img/"
DISPLAY, BODY = "Archivo Black", "Inter"
BLACK, GREY, MUTED, GREEN, RED = "111111", "222222", "5B6470", "2F8F1F", "C0281E"
CARD, PALE, WHITE = "F6F8F5", "F6F8F5", "FFFFFF"

prs = Presentation()
prs.slide_width, prs.slide_height = Emu(1920 * 6350), Emu(1080 * 6350)
BLANK = prs.slide_layouts[6]


def px(v):
    return Emu(int(v * 6350))


def rgb(h):
    return RGBColor.from_string(h)


def new_slide(bg=WHITE):
    s = prs.slides.add_slide(BLANK)
    s.background.fill.solid()
    s.background.fill.fore_color.rgb = rgb(bg)
    return s


def box(s, x, y, w, h, fill=CARD, radius=True):
    shp = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE if radius else MSO_SHAPE.RECTANGLE, px(x), px(y), px(w), px(h))
    shp.fill.solid()
    shp.fill.fore_color.rgb = rgb(fill)
    shp.line.fill.background()
    shp.shadow.inherit = False
    if radius:
        shp.adjustments[0] = min(0.5, 20 / min(w, h))
    return shp


def text(s, x, y, w, h, runs, size=30, color=GREY, font=BODY, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, spacing=1.15):
    """runs: str, or list of paragraphs; each paragraph is a str or a list of (text, bold[, color, size, font])."""
    tb = s.shapes.add_textbox(px(x), px(y), px(w), px(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    tf.vertical_anchor = anchor
    paras = [runs] if isinstance(runs, str) else runs
    for i, para in enumerate(paras):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align
        p.line_spacing = spacing
        if i:
            p.space_before = Pt(size * 0.35)
        for r in ([(para, False)] if isinstance(para, str) else para):
            run = p.add_run()
            run.text = r[0]
            run.font.bold = r[1]
            run.font.color.rgb = rgb(r[2] if len(r) > 2 and r[2] else color)
            run.font.size = Pt((r[3] if len(r) > 3 and r[3] else size) / 2)
            run.font.name = r[4] if len(r) > 4 and r[4] else font
    return tb


def bullets(s, x, y, w, h, items, size=30, color=GREY, gap=0.45, dot=GREEN):
    """Green square bullets; items are str or run lists like text()."""
    tb = text(s, x + 38, y, w - 38, h, items, size=size, color=color, spacing=1.2)
    for p in tb.text_frame.paragraphs[1:]:
        p.space_before = Pt(size * gap)
    # draw bullet squares at approximate line starts
    return tb


def kicker(s, t, x=120, y=96):
    text(s, x, y, 1600, 30, [[(t.upper(), True, GREEN, 22)]], size=22)


def title(s, t, size=84, x=120, y=134, w=1680, h=200):
    text(s, x, y, w, h, [[(t, False, BLACK, size, DISPLAY)]], size=size, spacing=0.95)


def foot(s, n):
    text(s, 120, 1022, 800, 24, [[("UrbanLens · The 4 Rifts", False, "8A929B", 18)]], size=18)
    text(s, 1700, 1022, 100, 24, [[(str(n), False, "8A929B", 18)]], size=18, align=PP_ALIGN.RIGHT)


def picture(s, path, x, y, w=None, h=None):
    return s.shapes.add_picture(IMG + path, px(x), px(y), px(w) if w else None, px(h) if h else None)


def card_list(s, x, y, w, h, heading, items, dark=False, size=24):
    box(s, x, y, w, h, fill=BLACK if dark else CARD)
    c = WHITE if dark else BLACK
    text(s, x + 38, y + 34, w - 76, 50, [[(heading, False, c, 36, DISPLAY)]], size=36)
    paras = [[("■  ", False, GREEN, size)] + [(r[0], r[1], "E5E7EB" if dark else GREY, size) for r in item] for item in items]
    tb = text(s, x + 38, y + 100, w - 76, h - 120, paras, size=size, spacing=1.2)
    for p in tb.text_frame.paragraphs[1:]:
        p.space_before = Pt(size * 0.4)


# 1 · Title
s = new_slide(PALE)
picture(s, "urbanlens-logo.jpg", 370, 70, w=1180)
text(s, 310, 640, 1300, 120, [[("AI that shows where Singapore needs shade, and how much cooler planting trees would make it.", False, "333333", 40)]],
     size=40, align=PP_ALIGN.CENTER)
text(s, 310, 810, 1300, 44, [[("The 4 Rifts", True, BLACK, 30), (" · Rayson · Ryutaro · Xiu Jee · Kai Zhe", False, BLACK, 30)]], size=30, align=PP_ALIGN.CENTER)
text(s, 310, 862, 1300, 30, [[("HackRift 2026", False, MUTED, 22)]], size=22, align=PP_ALIGN.CENTER)

# 2 · Problem
s = new_slide()
kicker(s, "The problem")
title(s, "Singapore is getting hotter, and the heat isn't spread evenly")
facts = [("37°C", RED, "Ang Mo Kio, 13 May 2023, matching Singapore's all-time record.", "Meteorological Service Singapore"),
         ("~4°C", RED, "Average urban heat island: built-up areas run hotter than green ones, over 7°C at some hours.", "Singapore urban climate research"),
         ("0.9–2.6°C", GREEN, "Cooler on tree-shaded streets. Greenery is one of the best ways to cool a city.", "Singapore field studies")]
for i, (big, col, body, src) in enumerate(facts):
    x = 120 + i * 572
    box(s, x, 360, 536, 330)
    text(s, x + 38, 392, 470, 100, [[(big, False, col, 96, DISPLAY)]], size=96)
    text(s, x + 38, 512, 470, 130, [body], size=28)
    text(s, x + 38, 640, 470, 30, [[(src, False, "6B7280", 18)]], size=18)
text(s, 120, 750, 1600, 120, [[("But where should we plant first, and how much cooler would it get? ", True, "333333", 34),
                               ("No public source shows greenery or heat for every neighbourhood, or what planting would change.", False, "333333", 34)]], size=34)
foot(s, 2)

# 3 · Who it helps
s = new_slide()
kicker(s, "Who it helps")
title(s, "Two kinds of users, one map")
card_list(s, 120, 290, 812, 520, "Urban planners & town councils", [
    [("See which zones miss greenery or heat goals", False)],
    [("Compare options: street trees, open-ground trees, rooftop gardens", False)],
    [("Estimate cooling and carbon before committing budget", False)],
    [("Build an island-wide plan and download a brief", False)]], size=28)
card_list(s, 988, 290, 812, 520, "Residents & commuters", [
    [("See how hot and green their own neighbourhood is", False)],
    [("Check live temperature and heat stress nearby", False)],
    [("Understand who is affected: e.g. ~135,000 bus and MRT taps a weekday at City Hall", False)],
    [("Learn with Ranger Ah Boy, a guided tour in plain English", False)]], size=28)
foot(s, 3)

# 4 · Solution
s = new_slide()
kicker(s, "The solution", y=150)
title(s, "763 zones, two goals", size=76, y=186, w=640, h=180)
text(s, 120, 380, 620, 90, ["UrbanLens splits Singapore into 1 km × 1 km zones and checks each against:"], size=30, color="333333")
box(s, 120, 486, 620, 130)
text(s, 152, 506, 560, 100, [[("At least 50% greenery", True), (" (ground, rooftop and vertical)", False)],
                             [("32°C or lower", True), (" estimated afternoon high", False)]], size=28)
legend = [("22A352", "Healthy & cool · 322"), ("F5A623", "Needs more greenery · 200"), ("8B5CF6", "Too hot in afternoons · 73"), ("EF4444", "Needs urgent action · 168")]
for i, (c, t) in enumerate(legend):
    box(s, 120, 650 + i * 44, 26, 26, fill=c)
    text(s, 162, 648 + i * 44, 560, 34, [t], size=26)
text(s, 120, 850, 620, 44, [[("441 of 763", True), (" mainland zones need action.", False)]], size=30)
picture(s, "map_crop.png", 780, 248, w=1060)

# 5 · Prototype
s = new_slide()
kicker(s, "Working prototype · rayyy-figgdyy.github.io/the4rifts")
title(s, "City Hall, from problem to plan", size=72)
pic = picture(s, "drawer_crop.png", 120, 250, h=690)
x2 = 120 + pic.width / 6350 + 40
pic2 = picture(s, "plan_modal.png", x2, 250, h=690)
text(s, 120, 952, pic.width / 6350, 30, [[("1 · Zone drawer: 24% green, 32.6°C", False, MUTED, 22)]], size=22, align=PP_ALIGN.CENTER)
text(s, x2, 952, pic2.width / 6350, 30, [[("2 · AI Action Plan: before and after", False, MUTED, 22)]], size=22, align=PP_ALIGN.CENTER)
x3 = x2 + pic2.width / 6350 + 50
items = [[("Zone drawer: ", True), ("greenery, tree shade, heat, carbon, commuter traffic, live NEA readings", False)],
         [("Action checklist: ", True), ("ranked options with cooling and greenery for each", False)],
         [("AI Auto-Optimize ", True), ("picks the actions; the plan takes City Hall from 24% to 43% green and 32.6°C to 32.04°C", False)],
         [("Time of day: ", True), ("see concrete zones hold heat after sunset", False)],
         [("Island Plan: ", True), ("add zones, then download or print a brief", False)]]
paras = [[("■  ", False, GREEN)] + list(it) for it in items]
tb = text(s, x3, 250, 1800 - x3, 700, paras, size=28, spacing=1.2)
for p in tb.text_frame.paragraphs[1:]:
    p.space_before = Pt(12)
foot(s, 5)

# 6 · AI
s = new_slide()
kicker(s, "What the AI does")
title(s, "Three models, each tested on areas they never saw", size=72)
rows = [("1", "Tree canopy model", "LightGBM",
         "Trained on Meta/WRI's 1 m canopy height map; estimates the tree share of every 10 m Sentinel-2 pixel, including street trees land-cover maps miss",
         [("R² 0.69", True), (" per pixel; ", False), ("5.5-point", True), (" error per zone vs 21.6 for a simple vegetation threshold", False)]),
        ("2", "Cooling model", "LightGBM, monotone",
         "Predicts each zone's surface temperature from canopy, greenery, water, buildings and roads; constrained so more greenery never predicts a hotter zone; Singapore-calibrated to air temperature",
         [("0.98°C", True), (" error, ", False), ("R² 0.86", True), (" on held-out 4 km blocks", False)]),
        ("3", "Recommender & Auto-Optimize", "",
         "Estimates how much street trees, open-ground trees and rooftop gardens fit in each zone, runs them through model 2, and ranks them",
         [("Street trees rank first in 217 of the 346 flagged zones; trees on open ground in 127", False)])]
cols = (120, 650, 1230)
for c, h in zip(cols, ("MODEL", "WHAT IT DOES", "HOW WELL IT WORKS")):
    text(s, c, 290, 500, 30, [[(h, True, "6B7280", 20)]], size=20)
for i, (n, name, sub, what, how) in enumerate(rows):
    y = 345 + i * 190
    line = s.shapes.add_connector(1, px(120), px(y - 14), px(1800), px(y - 14))
    line.line.color.rgb = rgb("E4E4E0")
    circ = s.shapes.add_shape(MSO_SHAPE.OVAL, px(120), px(y), px(46), px(46))
    circ.fill.solid(); circ.fill.fore_color.rgb = rgb(BLACK); circ.line.fill.background()
    circ.text_frame.text = n
    r = circ.text_frame.paragraphs[0].runs[0]; r.font.size = Pt(12); r.font.bold = True; r.font.color.rgb = rgb(WHITE); r.font.name = BODY
    circ.text_frame.paragraphs[0].alignment = PP_ALIGN.CENTER
    text(s, 182, y + 4, 440, 80, [[(name, True, BLACK, 30)]] + ([[(sub, False, "6B7280", 18)]] if sub else []), size=30)
    text(s, cols[1], y, 540, 170, [what], size=26)
    text(s, cols[2], y, 570, 170, [how], size=26)
foot(s, 6)

# 7 · How we built it
s = new_slide()
kicker(s, "How we built it")
title(s, "Open government and satellite data, end to end", size=72)
flow = [("Data", ["Sentinel-2 (30–54 cloud-free scenes)", "Landsat 8/9 surface temperature", "ESA WorldCover · Meta 1 m canopy",
                  "NEA weather stations (data.gov.sg)", "LTA DataMall passengers & traffic", "URA Master Plan boundaries", "HDB register · Overture Maps"], False),
        ("Pipeline", ["Python, GeoPandas, Rasterio, DuckDB", "1 km grid in SVY21", "Gap-filled Landsat from raw thermal bands (±0.35°C)", "HDB heights matched by address"], False),
        ("Models", ["LightGBM canopy model", "LightGBM cooling model", "Spatial cross-validation", "Recommender"], False),
        ("Web app", ["React, TypeScript, MapLibre", "Live NEA readings in the browser", "GitHub Pages, auto-deployed"], True)]
w, gap = 370, 66
for i, (h, lines, dark) in enumerate(flow):
    x = 120 + i * (w + gap)
    box(s, x, 280, w, 680, fill=BLACK if dark else CARD)
    text(s, x + 32, 312, w - 64, 50, [[(h, False, WHITE if dark else BLACK, 36, DISPLAY)]], size=36)
    text(s, x + 32, 380, w - 64, 560, [[(l, False, "E5E7EB" if dark else GREY, 25)] for l in lines], size=25, spacing=1.25)
    if i < 3:
        text(s, x + w + 8, 580, gap - 16, 60, [[("→", True, "B6BCC3", 54)]], size=54, align=PP_ALIGN.CENTER)
foot(s, 7)

# 8 · Impact
s = new_slide()
kicker(s, "Expected impact")
title(s, "If every flagged zone took its plan", size=72)
stats = [("346", "flagged zones planned"), ("5,102 ha", "of new greenery (~7,100 football fields)"),
         ("−0.59°C", "average afternoon cooling per zone; 168 zones reach both goals"), ("43,360 t", "CO₂ captured a year, like ~9,400 cars off the road")]
for i, (big, small) in enumerate(stats):
    x = 120 + i * 427
    box(s, x, 250, 399, 210)
    text(s, x + 34, 278, 340, 80, [[(big, False, GREEN, 74, DISPLAY)]], size=74)
    text(s, x + 34, 372, 340, 80, [[(small, False, GREY, 22)]], size=22)
picture(s, "deep_dive_city_hall.png", 120, 500, w=826)
text(s, 990, 500, 810, 50, [[("What the deep dives showed", False, BLACK, 36, DISPLAY)]], size=36)
dd = [[("Trees do the cooling; ", True), ("grass and roofs add greenery but little street-level cooling", False)],
      [("Tampines ", True), ("meets both goals with the listed actions", False)],
      [("City Hall & Tanjong Pagar ", True), ("top out at 41–43% green: dense centres need vertical greenery", False)],
      [("Jurong West ", True), ("needs cool roofs and shade alongside planting", False)]]
tb = text(s, 990, 566, 810, 340, [[("■  ", False, GREEN, 24)] + [(r[0], r[1], GREY, 24) for r in it] for it in dd], size=24, spacing=1.2)
for p in tb.text_frame.paragraphs[1:]:
    p.space_before = Pt(8)
text(s, 990, 910, 810, 30, [[("In zones handling over 11 million bus and MRT taps every weekday (LTA DataMall).", False, "6B7280", 18)]], size=18)
foot(s, 8)

# 9 · Limits and next steps
s = new_slide()
kicker(s, "Honest limits & next steps")
title(s, "What we'd do next", size=72)
card_list(s, 120, 270, 812, 560, "Limits today", [
    [("Zone temperatures are ", False), ("model estimates", True), (": Singapore has 16 suitable weather stations", False)],
    [("Satellites can't see ", False), ("green walls", True), (", so vertical greenery isn't counted", False)],
    [("Traffic congestion is a ", False), ("single snapshot", True), ("; hourly heat away from 2 PM is rule-based", False)],
    [("Amounts of greenery that fit are ", False), ("rough assumptions", True), (", not site surveys", False)]], size=26)
card_list(s, 988, 270, 812, 560, "Next steps", [
    [("Validate with ", False), ("street-level temperature sensors", True), (" in our deep-dive areas", False)],
    [("Add ", False), ("vertical greenery", True), (" data from NParks and building records", False)],
    [("A small backend for ", False), ("live traffic", True), (" and ", False), ("monthly satellite refreshes", True)],
    [("Pilot with town councils", True), (" to plan real planting", False)]], dark=True, size=26)
foot(s, 9)

# 10 · Team and links
s = new_slide(PALE)
picture(s, "urbanlens-logo.jpg", 510, 40, w=900)
text(s, 260, 520, 1400, 80, [[("The 4 Rifts", False, BLACK, 64, DISPLAY)]], size=64, align=PP_ALIGN.CENTER)
text(s, 260, 610, 1400, 50, ["Rayson · Ryutaro · Xiu Jee · Kai Zhe"], size=34, align=PP_ALIGN.CENTER)
for i, (label, link) in enumerate([("Try it", "rayyy-figgdyy.github.io/the4rifts"), ("Code", "github.com/Rayyy-figgdyy/the4rifts")]):
    y = 712 + i * 58
    pill = box(s, 610, y, 110, 42, fill=BLACK)
    pill.adjustments[0] = 0.5
    pill.text_frame.text = label
    r = pill.text_frame.paragraphs[0].runs[0]; r.font.size = Pt(11); r.font.bold = True; r.font.color.rgb = rgb(WHITE); r.font.name = BODY
    pill.text_frame.paragraphs[0].alignment = PP_ALIGN.CENTER
    text(s, 740, y + 2, 700, 42, [link], size=30, anchor=MSO_ANCHOR.MIDDLE)
text(s, 260, 900, 1400, 60, [[("Data: URA, NEA, LTA DataMall, HDB (data.gov.sg, Singapore Open Data Licence) · ESA WorldCover · Copernicus Sentinel-2 · "
                               "USGS Landsat · Meta/WRI canopy map · Overture Maps · OpenStreetMap", False, "6B7280", 18)]], size=18, align=PP_ALIGN.CENTER)

prs.save("UrbanLens_pitch_deck.pptx")
print("slides:", len(prs.slides))
