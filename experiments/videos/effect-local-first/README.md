# effect-local-first videos

Three silent, captioned videos about this repository, drawn by code. No footage, music, narration or outside artwork.

| Video | Question it answers | Length |
| --- | --- | --- |
| `state` | Where does the project stand on 25 December 2026? | 84.5 s |
| `product` | How do I run the quickstart, and how do I know it worked? | 81.0 s |
| `engineering` | What happens to the rows in a sync response that is cut short? | 89.5 s |

All are 1280x720 at 30 frames a second, H.264, with no audio stream. Captions are drawn into the picture and repeated in `captions/*.vtt` for a later voiceover. MP4s are not committed.

## Render and check

```sh
cd experiments/videos/effect-local-first
python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt
python3 render.py all --out out
python3 checks.py --videos out
```

`python3 render.py state --still 12.5 frame.png` draws one frame. `checks.py` needs a checkout of the repository around it, or `--repo PATH`.

It needs Python 3.10 or newer, Pillow, `ffmpeg` with libx264, `ffprobe`, and the Inter and DejaVu fonts. On Debian and Ubuntu the fonts are `fonts-inter` and `fonts-dejavu-core`; for other paths edit `FACES` in `draw.py`. Rendered with Pillow 13.0.0 and ffmpeg 6.1.1.

## What the checks cover

- Length, caption order, caption coverage, reading speed and line count.
- Every text box, four times a second: inside its panel and not touching another text.
- Every code excerpt against its source file, ignoring whitespace. Omitted lines show as `// ...`.
- The trace behind the engineering video still says what the captions say.
- Each MP4: size, frame rate, frame count, one video stream, and the frame in the middle of every caption against a fresh drawing.

They do not check that a line avoids a text, or that a layout reads well. Look at frames after a change.

## Refresh the data

| File | Made by |
| --- | --- |
| `data/registry.json` | `python3 data/snapshot_registry.py` |
| `data/trace.json` | `node experiments/videos/effect-local-first/trace/trace.ts experiments/videos/effect-local-first/data/trace.json`, from the repository root after `pnpm install --frozen-lockfile` |
| `data/local_checks.json` | Written by hand from the commands listed in `CITATIONS.md` |

The scenes read these files, but captions and commit dates are text. Read them again after a refresh.

## Limits

- The trace runs the real `ElectricCollection` and the real `@electric-sql/client` against a small stand-in server, not Electric or Postgres.
- Users, downloads, stars and growth had no source available, so the state video marks them unavailable.
