"""Save the example runs with the website, so they open without Earth Engine.

Run after changing the models or the examples: python export_examples.py [id ...]
Needs Earth Engine access and the cwebp command.
"""
import io
import json
import math
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

import ee
import numpy as np

from analysis import EE_SLOTS
from gee_service import initialize_gee
from main import ExplorationRequest, generate_prospectivity, get_analysis, layer_images

FRONTEND = Path(__file__).parent.parent / "frontend"
SOURCE = FRONTEND / "lib" / "examples.json"
TARGET = FRONTEND / "public" / "examples"
LONG_SIDE_PX = 1400
BLOCK_PX = 256
EARTH_RADIUS_M = 6378137
FLAT_LAYERS = {"lineaments", "masked_ground", "mined"}


def request_for(example: dict) -> ExplorationRequest:
    """The website's default settings, over the last complete calendar year."""
    year = date.today().year - 1
    w, s, e, n = example["bbox"]
    return ExplorationRequest(
        geometry={"type": "Polygon", "coordinates": [[[w, s], [e, s], [e, n], [w, n], [w, s]]]},
        commodity=example["model"], start_date=date(year, 1, 1), end_date=date(year + 1, 1, 1))


def stacked(images: dict, region: ee.Geometry) -> ee.Image:
    """Every layer as drawn on the map, in one image of RGBA bands."""
    parts = []
    for key, (image, vis) in images.items():
        rgb = image.clip(region).visualize(**vis)
        alpha = rgb.mask().reduce(ee.Reducer.min()).multiply(255)
        parts.append(ee.Image.cat([rgb, alpha]).unmask(0).toByte().rename([f"{key}_{c}" for c in "rgba"]))
    return ee.Image.cat(parts)


def fetch_block(image: ee.Image, grid: dict) -> np.ndarray:
    for attempt in range(5):
        try:
            with EE_SLOTS:
                return np.load(io.BytesIO(ee.data.computePixels({"expression": image, "fileFormat": "NPY", "grid": grid})))
        except ee.EEException as error:
            # Only being turned away for load is worth another try.
            if attempt == 4 or not any(w in str(error).lower() for w in ("too many", "concurren", "timed out", "unavailable", "internal")):
                raise
            time.sleep(3 * 2 ** attempt)
    raise AssertionError("unreachable")


def draw(images: dict, region: ee.Geometry, bbox: list) -> dict:
    """RGBA pictures in Web Mercator that cover exactly the example's rectangle.

    Asked for in blocks because Earth Engine runs out of memory on the whole.
    """
    w, s, e, n = bbox
    west, east = (EARTH_RADIUS_M * math.radians(v) for v in (w, e))
    south, north = (EARTH_RADIUS_M * math.asinh(math.tan(math.radians(v))) for v in (s, n))
    scale = max(east - west, north - south) / LONG_SIDE_PX
    width, height = round((east - west) / scale), round((north - south) / scale)
    sx, sy = (east - west) / width, (north - south) / height
    image = stacked(images, region)
    out = {key: np.zeros((height, width, 4), np.uint8) for key in images}

    def block(corner: tuple) -> None:
        x, y = corner
        size = {"width": min(BLOCK_PX, width - x), "height": min(BLOCK_PX, height - y)}
        got = fetch_block(image, {"dimensions": size, "crsCode": "EPSG:3857", "affineTransform": {
            "scaleX": sx, "shearX": 0, "translateX": west + x * sx, "shearY": 0, "scaleY": -sy, "translateY": north - y * sy}})
        for key in images:
            out[key][y:y + size["height"], x:x + size["width"]] = np.stack([got[f"{key}_{c}"] for c in "rgba"], axis=-1)

    corners = [(x, y) for y in range(0, height, BLOCK_PX) for x in range(0, width, BLOCK_PX)]
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(block, corners))
    return out


def save_webp(pixels: np.ndarray, path: Path) -> None:
    height, width, _ = pixels.shape
    header = f"P7\nWIDTH {width}\nHEIGHT {height}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n".encode()
    quality = ["-lossless"] if path.stem in FLAT_LAYERS else ["-q", "82"]
    subprocess.run(["cwebp", "-quiet", *quality, "-o", str(path), "--", "-"], input=header + pixels.tobytes(), check=True)


def save_example(example: dict) -> None:
    name = example["id"]
    req = request_for(example)
    result = dict(generate_prospectivity(req))
    a, _ = get_analysis(req)
    images = layer_images(a)
    fresh = TARGET / f".{name}"
    shutil.rmtree(fresh, ignore_errors=True)
    fresh.mkdir(parents=True)
    for key, pixels in draw(images, a.roi, example["bbox"]).items():
        save_webp(pixels, fresh / f"{key}.webp")
    result["layers"] = {key: f"/examples/{name}/{key}.webp" for key in images}
    (fresh / "result.json").write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    # Swap only once everything is in place, so a failed run keeps the old copy.
    shutil.rmtree(TARGET / name, ignore_errors=True)
    fresh.rename(TARGET / name)
    print(f"saved {name}: {len(images)} layers, {len(result['targets'])} areas", flush=True)


if __name__ == "__main__":
    if not initialize_gee():
        sys.exit("Earth Engine is not connected.")
    wanted = set(sys.argv[1:])
    examples = json.loads(SOURCE.read_text(encoding="utf-8"))
    if wanted - {e["id"] for e in examples}:
        sys.exit(f"Unknown example: {', '.join(sorted(wanted - {e['id'] for e in examples}))}")
    for item in examples:
        if not wanted or item["id"] in wanted:
            save_example(item)
