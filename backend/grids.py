"""Download the engine's layers for each place once, so calibration can run offline.

Usage: python grids.py samples.json OUTPUT_FOLDER   (about ten minutes, resumable)
"""
from __future__ import annotations

import io
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import ee
import numpy as np

from analysis import REFERENCE_BUFFER_M
from benchmark import PERIOD, SITES, window
from gee_service import get_aster_collection, get_dem, get_land_masks, get_s2_collection, get_s2_composite, initialize_gee
from prospectivity_model import SPECTRAL_KEYS
from spectral_indices import compute_aster_indices, compute_s2_indices, exposed_ground_mask
from structural_service import extract_lineaments, utm_crs

STRUCTURE = ["lineament_density", "lineament_intersections"]
MISSING = -9999.0
CELL_M = 60


def grid(site: dict) -> np.ndarray:
    roi = window(site)
    region = roi.buffer(REFERENCE_BUFFER_M, 100)
    crs = utm_crs(site["lon"], site["lat"])
    s2 = get_s2_composite(get_s2_collection(region, *PERIOD))
    masks = get_land_masks(s2)
    usable = exposed_ground_mask(s2).And(masks["water"].Not()).And(masks["built_or_crop"].Not())
    raw = ee.Image.cat([compute_s2_indices(s2), compute_aster_indices(get_aster_collection(region))]).select(SPECTRAL_KEYS)
    lines = extract_lineaments(get_dem(region), crs)
    layers = ee.Image.cat([raw, *(lines[k] for k in STRUCTURE)]).rename([*SPECTRAL_KEYS, *STRUCTURE]).updateMask(usable)
    layers = layers.focalMean(45, "circle", "meters").rename([*SPECTRAL_KEYS, *STRUCTURE])
    inside = ee.Image.constant(1).clip(roi).unmask(0).rename("inside")
    stack = layers.unmask(MISSING).addBands(masks["mined"].unmask(0).rename("mined")).addBands(inside).toFloat().clip(region).unmask(MISSING)
    data = ee.data.computePixels({
        "expression": stack.reproject(crs=crs, scale=CELL_M).clipToBoundsAndScale(geometry=region.bounds(), scale=CELL_M),
        "fileFormat": "NPY"})
    return np.load(io.BytesIO(data))


if __name__ == "__main__":
    if not initialize_gee():
        sys.exit("Earth Engine is not available.")
    places = json.loads(Path(sys.argv[1]).read_text())
    folder = Path(sys.argv[2])
    folder.mkdir(exist_ok=True)
    jobs = dict(SITES)
    jobs.update({n: {"lat": s["lat"], "lon": s["lon"], "shift": (0.0, 0.0)} for n, s in places.items() if n.startswith("random_")})

    def fetch(name: str) -> None:
        try:
            data = grid(jobs[name])
            np.save(folder / f"{name}.npy", data)
            print(name, data.shape, flush=True)
        except Exception as error:
            print(name, "failed:", str(error)[:200], flush=True)

    with ThreadPoolExecutor(2) as pool:
        list(pool.map(fetch, [n for n in jobs if not (folder / f"{n}.npy").exists()]))
