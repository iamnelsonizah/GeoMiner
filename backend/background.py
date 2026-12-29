"""Sample ordinary dry ground worldwide, to learn what mineral readings are unremarkable.

Windows are drawn at random from land that is dry, unvegetated and hilly, so
they resemble the terrain people explore. They were not checked for deposits:
"ordinary" means randomly chosen, not proven barren.

Usage: python background.py OUTPUT.json   (about six minutes, resumable)
"""
from __future__ import annotations

import json
import math
import random
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import ee

from benchmark import PERIOD, SITES, window
from gee_service import get_aster_collection, get_land_masks, get_s2_collection, get_s2_composite, initialize_gee
from prospectivity_model import EVIDENCE
from spectral_indices import compute_aster_indices, compute_s2_indices, exposed_ground_mask
from structural_service import utm_crs

SPECTRAL = [k for k, e in EVIDENCE.items() if e["group"] != "structure"]
WINDOWS = 60
PIXELS = 1200


def random_dry_points(count: int, seed: int = 20261229) -> list[tuple[float, float]]:
    """Uniform by area over the globe, kept where dry, bare and hilly."""
    rng = random.Random(seed)
    low, high = math.sin(math.radians(-50)), math.sin(math.radians(50))
    points = [(rng.uniform(-180, 180), math.degrees(math.asin(rng.uniform(low, high)))) for _ in range(9000)]
    greenest = ee.ImageCollection("MODIS/061/MOD13A1").filterDate("2023-01-01", "2024-01-01").select("NDVI").max().multiply(1e-4)
    slope = ee.Terrain.slope(ee.Image("USGS/GMTED2010_FULL").select("be75"))

    def passing(candidates: list, image: ee.Image, low_value: float, high_value: float) -> list:
        fc = ee.FeatureCollection([ee.Feature(ee.Geometry.Point(p), {"i": i}) for i, p in enumerate(candidates)])
        rows = image.rename("first").reduceRegions(fc, ee.Reducer.first(), 1000)
        return [candidates[i] for i in rows.filter(ee.Filter.And(
            ee.Filter.gt("first", low_value), ee.Filter.lt("first", high_value))).aggregate_array("i").getInfo()]

    chunks = [points[i:i + 1000] for i in range(0, len(points), 1000)]
    with ThreadPoolExecutor(2) as pool:
        dry = [p for part in pool.map(lambda c: passing(c, greenest, 0.04, 0.25), chunks) for p in part]
    keep = passing(dry, slope, 3, 90)
    far = [p for p in keep if all(math.hypot(p[0] - s["lon"], p[1] - s["lat"]) > 0.5 for s in SITES.values())]
    return far[:count]


def sample(site: dict) -> dict:
    roi = window(site)
    region = roi.buffer(1000, 100)
    crs = utm_crs(site["lon"], site["lat"])
    s2 = get_s2_composite(get_s2_collection(region, *PERIOD))
    masks = get_land_masks(s2)
    usable = exposed_ground_mask(s2).And(masks["water"].Not()).And(masks["built_or_crop"].Not())
    raw = ee.Image.cat([compute_s2_indices(s2), compute_aster_indices(get_aster_collection(region))]).select(SPECTRAL).updateMask(usable)
    raw = raw.focalMean(45, "circle", "meters").rename(SPECTRAL).updateMask(raw.mask().reduce(ee.Reducer.min()))
    distance = ee.FeatureCollection([ee.Feature(ee.Geometry.Point([site["lon"], site["lat"]]))]).distance(30000)
    stack = raw.addBands(distance.rename("distance_m")).addBands(masks["mined"].rename("mined")).toFloat()
    rows = stack.sample(region=roi, scale=90, projection=crs, numPixels=PIXELS, seed=1, dropNulls=True)
    names = [*SPECTRAL, "distance_m", "mined"]
    values = rows.reduceColumns(ee.Reducer.toList(len(names)), names).get("list").getInfo()
    return {"lat": site["lat"], "lon": site["lon"], "columns": names, "rows": [[round(v, 4) for v in r] for r in values]}


if __name__ == "__main__":
    if not initialize_gee():
        sys.exit("Earth Engine is not available.")
    target = Path(sys.argv[1])
    done = json.loads(target.read_text()) if target.exists() else {}
    if "_points" not in done:
        done["_points"] = random_dry_points(WINDOWS)
        target.write_text(json.dumps(done))
    jobs = dict(SITES)
    for i, (lon, lat) in enumerate(done["_points"]):
        jobs[f"random_{i:02d}"] = {"lat": lat, "lon": lon, "shift": (0.0, 0.0)}
    with ThreadPoolExecutor(2) as pool:
        waiting = {pool.submit(sample, s): n for n, s in jobs.items() if n not in done}
        for future in as_completed(waiting):
            name = waiting[future]
            try:
                done[name] = future.result()
                print(name, len(done[name]["rows"]), flush=True)
            except Exception as error:
                print(name, "failed:", str(error)[:160], flush=True)
            target.write_text(json.dumps(done))
