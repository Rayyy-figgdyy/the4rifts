"""Lays each voiceover line at its scene's start time and muxes it with the screen recording into an MP4."""
import json
import subprocess

segments = json.load(open("out/vo/segments.json"))
starts = {s["id"]: s["start"] for s in json.load(open("out/scenes.json"))}

inputs = ["-i", "out/urbanlens-demo.webm"]
filters = []
labels = []
for i, seg in enumerate(segments, start=1):
    if seg["id"] not in starts:
        continue
    inputs += ["-i", seg["file"]]
    delay = int(starts[seg["id"]])
    filters.append(f"[{i}:a]adelay={delay}|{delay},aresample=48000[a{i}]")
    labels.append(f"[a{i}]")
filters.append(f"{''.join(labels)}amix=inputs={len(labels)}:normalize=0:dropout_transition=0[vo]")

subprocess.run(
    ["ffmpeg", "-y", "-loglevel", "error", *inputs, "-filter_complex", ";".join(filters),
     "-map", "0:v", "-map", "[vo]", "-c:v", "libx264", "-preset", "slow", "-crf", "21", "-pix_fmt", "yuv420p",
     "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "out/urbanlens-demo.mp4"],
    check=True,
)
dur = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", "out/urbanlens-demo.mp4"],
                     capture_output=True, text=True, check=True).stdout.strip()
print(f"out/urbanlens-demo.mp4: {float(dur):.1f}s")
for s in json.load(open("out/scenes.json")):
    print(f"  {s['start'] / 1000:6.1f}s  {s['id']}")
