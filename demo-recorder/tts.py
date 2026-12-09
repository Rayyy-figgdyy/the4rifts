"""Voiceover for the UrbanLens pitch video, with Kokoro (open-source neural TTS, Apache 2.0).

Writes out/vo/<id>.wav (24 kHz mono) for each line in narration.json and out/vo/segments.json with their lengths.
If the whole narration runs longer than TARGET seconds, it is re-voiced slightly faster (at most 1.12x) so the
finished video stays under three minutes.
"""
import json
import os

import numpy as np
import soundfile as sf
from kokoro import KPipeline

VOICE = os.environ.get("VOICE", "af_heart")
TARGET = float(os.environ.get("TARGET", "150"))  # seconds of speech; scene changes and the end card add the rest
RATE = 24000
PAD = 0.35  # seconds of silence after each line, so lines don't run together

lines = json.load(open("narration.json"))
pipe = KPipeline(lang_code="a")


def voice(text: str, speed: float) -> np.ndarray:
    parts = []
    for _, _, audio in pipe(text, voice=VOICE, speed=speed, split_pattern=r"\n+"):
        parts.append(audio.numpy() if hasattr(audio, "numpy") else np.asarray(audio))
    return np.concatenate(parts + [np.zeros(int(PAD * RATE), dtype=np.float32)])


def render(speed: float):
    clips = {line["id"]: voice(line["text"], speed) for line in lines}
    return clips, sum(len(c) for c in clips.values()) / RATE


speed = 1.0
clips, total = render(speed)
if total > TARGET:
    speed = min(1.12, total / TARGET)
    clips, total = render(speed)

os.makedirs("out/vo", exist_ok=True)
segments = []
for line in lines:
    path = f"out/vo/{line['id']}.wav"
    sf.write(path, clips[line["id"]], RATE)
    segments.append({"id": line["id"], "file": path, "seconds": round(len(clips[line["id"]]) / RATE, 2)})
json.dump(segments, open("out/vo/segments.json", "w"), indent=1)
print(f"voice={VOICE} speed={speed:.2f} total={total:.1f}s")
for s in segments:
    print(f"  {s['id']}: {s['seconds']}s")
