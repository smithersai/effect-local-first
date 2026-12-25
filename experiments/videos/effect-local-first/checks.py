#!/usr/bin/env python3
"""Check the videos. Exits 1 and lists every problem it finds.

  python3 checks.py                 # scenes, layout, captions, code excerpts, data
  python3 checks.py --videos out    # the above, then the rendered MP4s
"""
import argparse
import hashlib
import json
import pathlib
import re
import subprocess

from PIL import Image, ImageChops, ImageStat

import draw
import render
from scenes import engineering, product

HERE = pathlib.Path(__file__).resolve().parent
problems = []


def need(ok, message):
    if not ok:
        problems.append(message)


def length(name):
    return sum(scene.seconds for scene in render.scenes(name))


def check_captions(name):
    cues = list(render.cues(name))
    shown = sum(b - a for a, b, _ in cues)
    need(45 <= length(name) <= 90, f"{name}: {length(name)} s is outside 45 to 90 s")
    need(shown / length(name) >= 0.9, f"{name}: captions cover only {shown / length(name):.0%}")
    end = 0
    for a, b, text in cues:
        need(a >= end and b <= length(name), f"{name}: caption out of order: {text}")
        need(len(text) / (b - a) <= 20, f"{name}: {len(text) / (b - a):.1f} characters a second: {text}")
        need(len(draw.balanced(text, draw.CAPTION_SIZE, "medium", draw.CAPTION_WIDTH)) <= 2, f"{name}: three lines: {text}")
        end = b
    path = HERE / "captions" / f"{name}.vtt"
    before = path.read_text(encoding="utf-8") if path.exists() else ""
    need(render.write_captions(name).read_text(encoding="utf-8") == before, f"{name}: captions/{name}.vtt was stale; rewritten")
    return shown / length(name)


def check_layout(name):
    """Every text stays inside its limits, and no two texts touch, at each quarter second."""
    frames, seen = 0, set()
    for scene in render.scenes(name):
        for n in range(int(scene.seconds * 4)):
            frame = draw.render(scene, n / 4)
            frames += 1
            for text, (x0, y0, x1, y1), (lx0, ly0, lx1, ly1) in frame.texts:
                if x0 < lx0 or y0 < ly0 or x1 > lx1 or y1 > ly1:
                    seen.add(f"{name}/{scene.name}: outside its limits: {text!r}")
            for i, (one, a, _) in enumerate(frame.texts):
                for two, b, _ in frame.texts[i + 1:]:
                    if min(a[2], b[2]) - max(a[0], b[0]) > 1 and min(a[3], b[3]) - max(a[1], b[1]) > 1:
                        seen.add(f"{name}/{scene.name}: {one!r} touches {two!r}")
    problems.extend(sorted(seen))
    return frames


def check_excerpts(repo):
    def squeeze(text):
        return re.sub(r"\s+", "", re.sub(r"^\s*//", "", text, flags=re.M))

    parts = [(product.SOURCE, code) for block in product.CODE.values()
             for code in "\n".join(block).split("\n\n")]
    parts += [(path, "\n".join(part)) for path, *blocks in engineering.CODE.values() for part in blocks]
    for path, code in parts:
        need(squeeze(code) in squeeze((repo / path).read_text()), f"not in {path}: {code.splitlines()[0]}")
    return len(parts)


def check_data():
    trace = engineering.TRACE
    need(len(engineering.BODY) == engineering.WHOLE["electric.shape.bytes"], "drawn body is not the traced body")
    need(trace["nextOffset"].startswith("offset=1_0"), "collection did not ask again from 1_0")
    need(trace["bare"]["nextOffset"].startswith("offset=2_0"), "client alone did not move to 2_0")
    need(len(trace["rows"]["last"]) == 3 and len(trace["bare"]["rows"]) == 2, "row counts differ from the video")
    wait = engineering.RETRIED - engineering.FAILED
    need(0.99 <= wait <= 1.35, f"the caption says about a second; the trace waited {wait:.2f} s")


def probe(path, *entries):
    out = subprocess.run(["ffprobe", "-v", "error", *entries, "-of", "json", str(path)], check=True, capture_output=True)
    return json.loads(out.stdout)


def check_video(name, folder):
    path = folder / f"{name}.mp4"
    if not path.exists():
        return need(False, f"{path} is missing")
    info = probe(path, "-count_frames", "-show_entries", "stream=codec_type,codec_name,width,height,r_frame_rate,nb_read_frames:format=duration")
    video = info["streams"][0]
    need([s["codec_type"] for s in info["streams"]] == ["video"], f"{name}: streams other than one video")
    need((video["width"], video["height"], video["r_frame_rate"]) == (draw.W, draw.H, f"{draw.FPS}/1"), f"{name}: wrong size or rate")
    seconds = float(info["format"]["duration"])
    need(abs(seconds - length(name)) < 0.1, f"{name}: {seconds} s, expected {length(name)} s")
    need(int(video["nb_read_frames"]) == round(length(name) * draw.FPS), f"{name}: wrong frame count")
    # The middle of every caption, decoded from the file, must be the frame the source draws.
    worst = 0
    for a, b, text in render.cues(name):
        n = round((a + b) / 2 * draw.FPS)
        raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{(n - 0.25) / draw.FPS:.5f}", "-i", str(path), "-frames:v", "1",
                              "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], check=True, capture_output=True).stdout
        scene, t = render.locate(name, n / draw.FPS)
        drawn = draw.render(scene, t).finish()
        off = max(ImageStat.Stat(ImageChops.difference(Image.frombytes("RGB", drawn.size, raw), drawn)).mean)
        worst = max(worst, off)
        need(off < 4, f"{name}: frame {n} differs from its source by {off:.1f}: {text}")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    print(f"{name}.mp4  {seconds:.3f} s  {video['nb_read_frames']} frames  {path.stat().st_size} bytes  no audio  "
          f"worst frame difference {worst:.2f}/255  sha256 {digest}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", type=pathlib.Path, default=HERE.parents[2])
    parser.add_argument("--videos", type=pathlib.Path)
    args = parser.parse_args()
    for name in render.VIDEOS:
        cover = check_captions(name)
        print(f"{name}: {length(name)} s, captions on screen {cover:.0%}, layout checked at {check_layout(name)} moments")
    print(f"{check_excerpts(args.repo)} code excerpts compared with {args.repo}")
    check_data()
    if args.videos:
        for name in render.VIDEOS:
            check_video(name, args.videos)
    for problem in problems:
        print("PROBLEM", problem)
    raise SystemExit(1 if problems else 0)


if __name__ == "__main__":
    main()
