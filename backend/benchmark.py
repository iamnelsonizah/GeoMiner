"""How well does the score pick out known mineral systems?

For each site, the mean score within 1.5 km of the deposit is compared with the
same 1.5 km mean everywhere else in a roughly 20 x 20 km window. The result is
the percentage of ground that scores lower: 50 is chance, 100 is best.

This is a small check on well-exposed deposits, not a validation study. See
validation_protocol.md for what that would take.

Usage: python benchmark.py [site ...]
"""
from __future__ import annotations

import json
import sys
from concurrent.futures import ThreadPoolExecutor

import ee

from analysis import Analysis
from gee_service import initialize_gee

# Deposits sit off-centre in their windows so position gives nothing away.
# "development" sites informed the default weights. "held_out" sites were chosen
# before scoring and played no part in setting them; only those test the model.
SITES = {
    "filo_del_sol": {"set": "development", "model": "porphyry_cu_au", "lat": -28.4906, "lon": -69.6572,
                     "shift": (0.03, -0.04), "coordinates": "Wikipedia"},
    "taca_taca": {"set": "development", "model": "porphyry_cu_au", "lat": -24.5831, "lon": -67.7331,
                  "shift": (-0.04, 0.03), "coordinates": "Mindat"},
    "altar": {"set": "development", "model": "porphyry_cu_au", "lat": -31.4833, "lon": -70.4667,
              "shift": (0.04, 0.03), "coordinates": "CONICET repository abstract, to the nearest minute"},
    "los_azules": {"set": "development", "model": "porphyry_cu_au", "lat": -31.10, "lon": -70.22,
                   "shift": (-0.03, -0.04), "coordinates": "approximate, not from a published source"},
    "cuprite": {"set": "development", "model": "epithermal_au", "lat": 37.53, "lon": -117.19,
                "shift": (0.04, -0.03), "coordinates": "approximate, not from a published source"},
    "goldfield": {"set": "development", "model": "epithermal_au", "lat": 37.715, "lon": -117.21,
                  "shift": (-0.04, -0.03), "coordinates": "approximate, not from a published source"},
    "agua_rica": {"set": "held_out", "model": "porphyry_cu_au", "lat": -27.3733, "lon": -66.3128,
                  "shift": (0.03, 0.04), "coordinates": "Wikipedia"},
    "relincho": {"set": "held_out", "model": "porphyry_cu_au", "lat": -28.5190, "lon": -70.3150,
                 "shift": (-0.03, 0.04), "coordinates": "goldsilver.ai"},
    "el_morro": {"set": "held_out", "model": "porphyry_cu_au", "lat": -28.6330, "lon": -69.8830,
                 "shift": (0.04, -0.03), "coordinates": "goldsilver.ai"},
    "reko_diq": {"set": "held_out", "model": "porphyry_cu_au", "lat": 29.14, "lon": 62.1125,
                 "shift": (-0.04, -0.03), "coordinates": "Wikipedia"},
    "pascua_lama": {"set": "held_out", "model": "epithermal_au", "lat": -29.3231, "lon": -70.0233,
                    "shift": (0.03, 0.04), "coordinates": "Wikipedia"},
    "veladero": {"set": "held_out", "model": "epithermal_au", "lat": -29.4092, "lon": -69.8950,
                 "shift": (-0.04, 0.03), "coordinates": "Wikipedia (operating mine)"},
    "el_indio": {"set": "held_out", "model": "epithermal_au", "lat": -29.7451, "lon": -69.9664,
                 "shift": (0.04, -0.04), "coordinates": "Wikipedia (closed mine)"},
}
PERIOD = ("2024-01-01", "2025-01-01")
RADIUS_M = 1500


def window(site) -> ee.Geometry:
    dlat, dlon = site["shift"]
    lat, lon = site["lat"] + dlat, site["lon"] + dlon
    return ee.Geometry.Rectangle([lon - 0.1, lat - 0.09, lon + 0.1, lat + 0.09])


def percentile_of_deposit(score: ee.Image, site, crs: str) -> float | None:
    roi = window(site)
    grid = score.rename("score").reproject(crs=crs, scale=90)
    smooth = grid.focalMean(RADIUS_M, "circle", "meters").reproject(crs=crs, scale=270)
    here = smooth.reduceRegion(ee.Reducer.first(), ee.Geometry.Point([site["lon"], site["lat"]]), 270, crs).get("score")
    lower = smooth.lt(ee.Image.constant(ee.Number(here))).reduceRegion(
        ee.Reducer.mean(), roi, 270, crs, maxPixels=1e8, tileScale=4).values().get(0)
    value = ee.Algorithms.If(here, lower, None)
    result = ee.List([value]).getInfo()[0]
    return None if result is None else round(100 * result, 1)


def run(name: str):
    site = SITES[name]
    try:
        a = Analysis(window(site), site["model"], *PERIOD)
        return name, {"set": site["set"], "model": site["model"], "percentile": percentile_of_deposit(a.score, site, a.crs),
                      "aster_used": a.aster_used, "usable_pct": round(100 * a.coverage["usable"])}
    except Exception as error:  # report the failed site, keep the others
        return name, {"set": site["set"], "model": site["model"], "error": str(error)[:300]}


if __name__ == "__main__":
    if not initialize_gee():
        sys.exit("Earth Engine is not available.")
    names = sys.argv[1:] or list(SITES)
    with ThreadPoolExecutor(2) as pool:
        results = dict(pool.map(run, names))
    print(json.dumps(results, indent=2))
    for group in ("development", "held_out"):
        rows = [r for r in results.values() if r["set"] == group]
        values = [r["percentile"] for r in rows if r.get("percentile") is not None]
        if values:
            print(f"{group}: mean percentile {sum(values) / len(values):.1f} "
                  f"over {len(values)} of {len(rows)} sites (chance = 50)")
