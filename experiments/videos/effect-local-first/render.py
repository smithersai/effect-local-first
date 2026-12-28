#!/usr/bin/env python3
"""Render the effect-local-first videos.

  python3 render.py all                    # out/state.mp4, out/product.mp4, out/engineering.mp4 and captions/*.vtt
  python3 render.py state --out DIR        # one video
  python3 render.py state --still 12.5 f.png   # one frame, no video
  python3 render.py --captions             # captions only
"""
import argparse
import importlib
import pathlib
import subprocess

import draw

HERE = pathlib.Path(__file__).resolve().parent
VIDEOS = ("state", "product", "engineering")


def scenes(name):
    return importlib.import_module(f"scenes.{name}").SCENES


def stamp(seconds):
    ms = round(seconds * 1000)
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02}.{ms % 1000:03}"


def cues(name):
    start = 0.0
    for scene in scenes(name):
        for a, b, text in scene.captions:
            yield start + a, start + b, text
        start += scene.seconds


def write_captions(name):
    body = "WEBVTT\n"
    for n, (a, b, text) in enumerate(cues(name), 1):
        lines = "\n".join(draw.balanced(text, draw.CAPTION_SIZE, "medium", draw.CAPTION_WIDTH))
        body += f"\n{n}\n{stamp(a)} --> {stamp(b)}\n{lines}\n"
    path = HERE / "captions" / f"{name}.vtt"
    path.write_text(body, encoding="utf-8")
    return path


def locate(name, at):
    for scene in scenes(name):
        if at < scene.seconds:
            return scene, at
        at -= scene.seconds
    raise SystemExit("time is past the end")


def video(name, out):
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"{name}.mp4"
    command = [
        "ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{draw.W}x{draw.H}",
        "-r", str(draw.FPS), "-i", "-", "-an",
        # HD players assume BT.709, so convert to it and say so.
        "-vf", "scale=out_color_matrix=bt709:out_range=tv", "-colorspace", "bt709", "-color_primaries", "bt709",
        "-color_trc", "bt709", "-color_range", "tv",
        "-c:v", "libx264", "-preset", "medium", "-crf", "17",
        "-pix_fmt", "yuv420p", "-threads", "1", "-movflags", "+faststart", str(path),
    ]
    encoder = subprocess.Popen(command, stdin=subprocess.PIPE)
    for scene in scenes(name):
        for n in range(round(scene.seconds * draw.FPS)):
            encoder.stdin.write(draw.render(scene, n / draw.FPS).finish().tobytes())
    encoder.stdin.close()
    if encoder.wait():
        raise SystemExit("ffmpeg failed")
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("video", nargs="?", choices=(*VIDEOS, "all"), default="all")
    parser.add_argument("--out", type=pathlib.Path, default=HERE / "out")
    parser.add_argument("--still", nargs=2, metavar=("SECONDS", "PNG"))
    parser.add_argument("--captions", action="store_true")
    args = parser.parse_args()
    if args.still:
        scene, t = locate(args.video, float(args.still[0]))
        draw.render(scene, t).finish().save(args.still[1])
        return
    for name in VIDEOS if args.video == "all" else (args.video,):
        print(write_captions(name))
        if not args.captions:
            print(video(name, args.out), flush=True)


if __name__ == "__main__":
    main()
