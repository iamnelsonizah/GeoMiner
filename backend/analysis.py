"""One pipeline shared by the API, the exports and the benchmark."""
from __future__ import annotations

import logging
import os
from concurrent.futures import ThreadPoolExecutor
from threading import BoundedSemaphore
from typing import Any, Callable, Dict, List

import ee

from gee_service import (
    get_aster_collection, get_dem, get_land_masks, get_s2_collection, get_s2_composite,
)
from prospectivity_model import (
    ASTER_KEYS, COMMODITY_PROFILES, bounds_from_stats, fuse, normalise, resolve_weights, smooth,
)
from spectral_indices import compute_aster_indices, compute_s2_indices, exposed_ground_mask
from structural_service import GRID_M, extract_lineaments, utm_crs

logger = logging.getLogger("analysis")

# Shared by every request in this process. Earth Engine's restricted mode
# rejects work beyond a very small number of simultaneous computations.
EE_SLOTS = BoundedSemaphore(int(os.getenv("GEE_MAX_CONCURRENCY", "2")))

REFERENCE_BUFFER_M = 5000
STATS_SCALE_M = 90
MIN_ASTER_COVERAGE = 0.85
MIN_USABLE_FRACTION = 0.02


class NoDataError(ValueError):
    """The area cannot be analysed with the available imagery."""


def parallel(jobs: Dict[str, Callable[[], Any]]) -> Dict[str, Any]:
    """Run blocking Earth Engine requests together. Any failure propagates."""
    def limited(job: Callable[[], Any]) -> Any:
        with EE_SLOTS:
            return job()

    with ThreadPoolExecutor(max_workers=max(1, len(jobs))) as pool:
        futures = {name: pool.submit(limited, job) for name, job in jobs.items()}
        return {name: future.result() for name, future in futures.items()}


class Analysis:
    """Lazy Earth Engine images plus the few numbers needed to combine them."""

    def __init__(self, roi: ee.Geometry, model: str, start_date: str, end_date: str,
                 mask_vegetation: bool = True, mask_mines: bool = True, custom_weights: Dict[str, float] | None = None,
                 top_percent: float = 5.0):
        self.roi, self.model = roi, model
        self.profile = COMMODITY_PROFILES[model]
        self.requested_weights = custom_weights or self.profile["weights"]
        self.region = roi.buffer(REFERENCE_BUFFER_M, 100)
        self.warnings: List[str] = []

        s2_scenes = get_s2_collection(self.region, start_date, end_date)
        aster_scenes = get_aster_collection(self.region)
        meta = parallel({
            "centroid": lambda: roi.centroid(100).coordinates().getInfo(),
            "s2": lambda: s2_scenes.size().getInfo(),
            "aster": lambda: aster_scenes.size().getInfo(),
        })
        self.scene_counts = {"sentinel2": meta["s2"], "aster": meta["aster"]}
        if not meta["s2"]:
            raise NoDataError("No Sentinel-2 scenes with under 40% cloud were found for these dates. Try a longer period.")
        self.crs = utm_crs(*meta["centroid"])

        self.s2 = get_s2_composite(s2_scenes)
        self.dem = get_dem(self.region)
        self.structure = extract_lineaments(self.dem, self.crs)
        self.masks = get_land_masks(self.s2)
        exposed = exposed_ground_mask(self.s2)

        layers = [compute_s2_indices(self.s2),
                  self.structure["lineament_density"], self.structure["lineament_intersections"]]
        if meta["aster"]:
            layers.append(compute_aster_indices(aster_scenes))
        self.raw = ee.Image.cat(layers)

        bedrock = self.masks["water"].Not().And(self.masks["built_or_crop"].Not())
        self.usable = bedrock.And(exposed) if mask_vegetation else bedrock
        # Pits and dumps would stretch the scale, so they never set the limits.
        undisturbed = self.usable.And(self.masks["mined"].Not()) if mask_mines else self.usable

        keys = [k for k in self.requested_weights if k not in ASTER_KEYS or meta["aster"]]
        wants_aster = any(k in ASTER_KEYS and self.requested_weights[k] > 0 for k in self.requested_weights)
        clear = self.s2.select("B4").mask().unmask(0)
        coverage = ee.Image.cat([
            clear.rename("clear"),
            clear.And(exposed.unmask(0).Not()).rename("vegetated"),
            self.masks["water"].rename("water"),
            self.masks["built_or_crop"].rename("built_or_crop"),
            self.masks["mined"].rename("mined"),
            self.usable.unmask(0).rename("usable"),
        ])
        first = {
            "percentiles": lambda: self.raw.select(keys).updateMask(undisturbed).reduceRegion(
                ee.Reducer.percentile([2, 98]), self.region, STATS_SCALE_M, self.crs, maxPixels=1e8).getInfo(),
            "coverage": lambda: coverage.reduceRegion(
                ee.Reducer.mean(), roi, STATS_SCALE_M, self.crs, maxPixels=1e8).getInfo(),
            "area_m2": lambda: roi.area(10).getInfo(),
        }
        if meta["aster"] and wants_aster:
            first["aster"] = lambda: self.raw.select("sericite").mask().unmask(0).updateMask(self.usable).reduceRegion(
                ee.Reducer.mean(), roi, STATS_SCALE_M, self.crs, maxPixels=1e8).get("sericite").getInfo()
        got = parallel(first)
        self.coverage = {k: float(v or 0) for k, v in got["coverage"].items()}
        self.area_ha = got["area_m2"] / 1e4
        if self.coverage["usable"] < MIN_USABLE_FRACTION:
            raise NoDataError(
                "Less than 2% of this area is exposed, cloud-free ground "
                f"({self.coverage['vegetated']:.0%} is vegetated). Satellite mineral mapping will not work here.")

        self.aster_coverage = float(got.get("aster") or 0)
        self.aster_used = wants_aster and self.aster_coverage >= MIN_ASTER_COVERAGE
        if wants_aster and not self.aster_used:
            self.warnings.append(
                f"ASTER covers {self.aster_coverage:.0%} of usable ground, so mineral-specific layers were dropped. "
                "Alteration relies on the undivided Sentinel-2 hydroxyl ratio.")
        if self.coverage["usable"] < 0.40:
            self.warnings.append(f"Only {self.coverage['usable']:.0%} of the area could be scored. The rest is masked, not barren.")

        self.weights = resolve_weights(self.requested_weights, self.aster_used)
        self.bounds = bounds_from_stats(got["percentiles"], list(self.weights))
        evidence = normalise(self.raw, self.bounds).updateMask(self.usable)
        # Every pixel needs every layer, otherwise area means would not add up.
        complete = evidence.mask().reduce(ee.Reducer.min())
        self.evidence = smooth(evidence.updateMask(complete))
        self.score = fuse(self.evidence, self.weights)

        self.top_percent = top_percent
        ground = self.masks["mined"].Not() if mask_mines else ee.Image(1)
        cuts = self.score.updateMask(ground).reduceRegion(
            ee.Reducer.percentile([80, 100 - top_percent], ["p80", "top"]), roi, GRID_M * 2, self.crs,
            maxPixels=1e8).getInfo()
        if cuts.get("score_top") is None:
            raise NoDataError("No ground has all the evidence layers this model needs.")
        self.cutoff, self.moderate = float(cuts["score_top"]), float(cuts["score_p80"])
