import argparse, hashlib, json, math, os, shutil, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "pipeline" / "out"
SETTINGS = json.loads((ROOT / "pipeline" / "settings.json").read_text(encoding="utf-8"))
PLAN = json.loads((ROOT / "pipeline" / "plan.json").read_text(encoding="utf-8"))["units"]
STATES = ["hover", "drag", "attack"]
WIDTH = SETTINGS["sprite"]
THUMB_HEIGHT = 320
REF_W, REF_H = 800, 1440
FIGURE_H, FOOT_Y = REF_H * 0.70, REF_H * 0.88
PLINTH_RX = FIGURE_H * 0.22
BODY_SHARE = 0.09
PAWN_FIT, PAWN_FLOOR = REF_H * 0.64, REF_H * 0.88
MARGIN = WIDTH / 30
PLINTH = ("#a29fb4", "#d1ccdc")


CELL = (WIDTH, round(WIDTH * 1.8))


def alpha_box(image, threshold=8):
    return image.getchannel("A").point(lambda v: 255 if v > threshold else 0).getbbox()


def body_top(figure):
    mask = figure.getchannel("A").point(lambda v: 255 if v > 8 else 0)
    box = mask.getbbox()
    if not box:
        return 0
    rows = mask.crop(box).resize((1, box[3] - box[1]), Image.BOX).tobytes()
    need = BODY_SHARE * (box[3] - box[1]) / (box[2] - box[0]) * 255
    return box[1] + next((y for y, v in enumerate(rows) if v >= need), 0)


def feet_centre(figure):
    band = figure.getchannel("A").point(lambda v: 255 if v > 8 else 0).crop((0, round(figure.height * 0.94), figure.width, figure.height))
    box = band.getbbox()
    return (box[0] + box[2] - 1) / 2 if box else figure.width / 2


class Frame:
    """One recorded frame, decoded once and trimmed to what is drawn."""

    def __init__(self, path):
        image = Image.open(path).convert("RGBA")
        self.width = image.width
        self.box = alpha_box(image, 1) or (0, 0, 1, 1)
        self.image = image.crop(self.box)


def reference(frames, bodied):
    heights, feet, floor = [], [], 0
    for frame in frames:
        box = alpha_box(frame.image)
        heights.append(box[3] - (body_top(frame.image) if bodied else box[1]))
        feet.append(frame.box[0] + box[0] + feet_centre(frame.image.crop(box)))
        floor = max(floor, frame.box[1] + box[3])
    return {"height": sorted(heights)[len(heights) // 2], "floor": floor, "foot": sum(feet) / len(feet)}


def plinth_shape(width):
    k = width / REF_W
    radius, ry = PLINTH_RX * k, PLINTH_RX * k * 0.28
    centre = FOOT_Y * k - ry * 0.35
    discs = [{"rx": round(rx, 2), "y": round(centre + FIGURE_H * k * (0.04 + rise), 2), "drop": round(FIGURE_H * k * 0.05, 2), "tone": tone}
             for tone, (rx, rise) in enumerate(((radius, 0.00), (radius * 0.815, -0.03)))]
    return {"cx": width / 2, "ry": round(ry, 2), "discs": discs}


def plinth_box(shape):
    wide = max(d["rx"] for d in shape["discs"])
    return (shape["cx"] - wide, min(d["y"] for d in shape["discs"]) - shape["ry"], shape["cx"] + wide, max(d["y"] + d["drop"] for d in shape["discs"]) + shape["ry"])


def placement(ref, pawn):
    k = WIDTH / REF_W
    scale = (PAWN_FIT if pawn else FIGURE_H) * k / ref["height"]
    floor = (PAWN_FLOOR if pawn else FOOT_Y) * k
    return scale, ref["foot"] - WIDTH / 2 / scale, ref["floor"] - floor / scale


def crop_of(frames, scale, left, top, pawn):
    union = None if pawn else plinth_box(plinth_shape(WIDTH))
    for frame in frames:
        box = frame.box
        placed = ((box[0] - left) * scale, (box[1] - top) * scale, (box[2] - left) * scale, (box[3] - top) * scale)
        union = placed if union is None else (min(union[0], placed[0]), min(union[1], placed[1]), max(union[2], placed[2]), max(union[3], placed[3]))
    even = lambda value, rounding: int(rounding(value / 2)) * 2
    return (max(0, even(union[0] - MARGIN, math.floor)), max(0, even(union[1] - MARGIN, math.floor)),
            min(CELL[0], even(union[2] + MARGIN, math.ceil)), min(CELL[1], even(union[3] + MARGIN, math.ceil)))


def scaled(frame, scale, left, top, crop):
    """A frame at sprite size: resampled once straight from the source, premultiplied and placed to a fraction of a pixel."""
    source = (left + crop[0] / scale, top + crop[1] / scale, left + crop[2] / scale, top + crop[3] / scale)
    region = (math.floor(source[0]) - 4, math.floor(source[1]) - 4, math.ceil(source[2]) + 4, math.ceil(source[3]) + 4)
    patch = Image.new("RGBA", (region[2] - region[0], region[3] - region[1]))
    patch.paste(frame.image, (frame.box[0] - region[0], frame.box[1] - region[1]))
    patch = patch.convert("RGBa")
    box = (source[0] - region[0], source[1] - region[1], source[2] - region[0], source[3] - region[1])
    return patch.resize((crop[2] - crop[0], crop[3] - crop[1]), Image.HAMMING, box=box).convert("RGBA")


def sheet(frames, destination):
    width, height = frames[0].size
    cols = max(1, min(len(frames), round(math.sqrt(len(frames) * height / width))))
    grid = Image.new("RGBA", (cols * width, math.ceil(len(frames) / cols) * height))
    for index, frame in enumerate(frames):
        grid.paste(frame, (index % cols * width, index // cols * height))
    grid.save(destination, "WEBP", quality=94, alpha_quality=100, method=5)
    return cols


def thumbnail(frame, crop, destination):
    canvas = Image.new("RGBA", CELL)
    canvas.paste(frame, crop[:2])
    canvas.thumbnail((CELL[0], THUMB_HEIGHT), Image.LANCZOS)
    canvas.save(destination, "WEBP", quality=94, alpha_quality=100, method=5)


def ends_of(unit):
    return {state: (unit.get("ends") or {}).get(state) or (unit.get(state) or {}).get("end") or SETTINGS["ends"][state] for state in STATES}


def clips_needed(ends):
    return ["idle"] + [clip for state in STATES for clip in [f"{state}-in", f"{state}-out", *([] if ends[state] == "hold" else [state])]]


def frame_sets(folder, ends):
    needed = clips_needed(ends)
    extra = sorted(p.name for p in folder.glob("idle-*") if p.is_dir())
    sets = {clip: sorted((folder / clip).glob("*.png")) for clip in needed + extra}
    missing = [clip for clip, paths in sets.items() if not paths]
    if missing:
        raise ValueError(f"missing frames: {', '.join(missing)}")
    return sets


def structure(written, ends):
    idle = [written["idle"]] + [written[name] for name in sorted(written) if name.startswith("idle-")]
    states = {}
    for state in STATES:
        states[state] = {"in": written[f"{state}-in"], "out": written[f"{state}-out"], "end": ends[state]}
        if ends[state] != "hold":
            states[state]["loop"] = written[state]
    return {"idle": idle if len(idle) > 1 else idle[0], **states}


def revision(unit, sets):
    digest = hashlib.sha1(Path(__file__).read_bytes())
    digest.update(json.dumps([unit, SETTINGS["fps"], [[clip, [[p.name, p.stat().st_size] for p in paths]] for clip, paths in sorted(sets.items())]], sort_keys=True).encode())
    return digest.hexdigest()[:12]


def compose(uid, frames=OUT / "frames", processed=OUT, force=False, unit=None, threads=1):
    pawn = uid.startswith("pawn-")
    unit = unit or ({"name": "Horse-eared pawn", "side": uid[5:]} if pawn else PLAN[uid])
    ends = ends_of(unit)
    sets = frame_sets(Path(frames) / uid, ends)
    out = Path(processed) / "units" / uid
    stamp = revision(unit, sets)
    if not force and (out / "unit.json").exists() and json.loads((out / "unit.json").read_text(encoding="utf-8")).get("revision") == stamp:
        return False

    building = out.with_name(f"{uid}.new")
    shutil.rmtree(building, ignore_errors=True)
    building.mkdir(parents=True)
    with ThreadPoolExecutor(max(1, threads)) as pool:
        loaded = {clip: list(pool.map(Frame, paths)) for clip, paths in sets.items()}
        every = [frame for clip in loaded.values() for frame in clip]
        scale, left, top = placement(reference(loaded["idle"][::3], bodied=not pawn), pawn)
        crop = crop_of(every, scale, left, top, pawn)

        def write(clip):
            images = [scaled(frame, scale, left, top, crop) for frame in loaded[clip]]
            if clip == "idle":
                thumbnail(images[0], crop, building / "thumb.webp")
            return clip, {"file": f"{clip}.webp", "frames": len(images), "cols": sheet(images, building / f"{clip}.webp")}

        written = dict(pool.map(write, sets))

    kept = {key: unit[key] for key in ("name", "outfit", "outfits", "chara", "dress", "side") if key in unit}
    table = {"id": uid, **kept, "fps": SETTINGS["fps"], "source": every[0].width, "revision": stamp, "cell": list(CELL),
             "crop": [crop[0], crop[1], crop[2] - crop[0], crop[3] - crop[1]], "plinth": None if pawn else plinth_shape(WIDTH), "clips": structure(written, ends)}
    (building / "unit.json").write_text(json.dumps(table, ensure_ascii=False, indent=1), encoding="utf-8")
    shutil.rmtree(out, ignore_errors=True)
    building.rename(out)
    return True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("ids", nargs="+")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--threads", type=int, default=os.cpu_count())
    args = parser.parse_args()
    failed = 0
    for uid in args.ids:
        try:
            print(f"OK {uid} {'built' if compose(uid, force=args.force, threads=args.threads) else 'unchanged'}", flush=True)
        except Exception as error:
            failed += 1
            print(f"FAIL {uid} {type(error).__name__}: {error}", flush=True)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
