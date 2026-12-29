import json
import logging
import math
import os
import time
from collections import OrderedDict
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
from pathlib import Path
from threading import Lock
from typing import Any, Dict, List, Optional

import ee
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from shapely.geometry import shape

from analysis import EE_SLOTS, REFERENCE_BUFFER_M, Analysis, NoDataError, parallel
from baselines import PUBLIC_BASELINES
from gee_service import get_map_tile_url, initialize_gee
from prospectivity_model import (
    COMMODITY_PROFILES, EVIDENCE, GROUPS, HEAT_PALETTE, MIN_FOOTPRINT_HA, ORDINARY, describe_areas, extract_areas,
)
from rate_limiter import IPRateLimiter, RateLimitMiddleware
from spectral_indices import NDVI_LIMIT, reflectance_vis
from structural_service import GRID_M
from validation import VALIDATION_PROTOCOL, leave_one_district_out_splits, validate_occurrence_records

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("GeoMiner")

BENCHMARK = json.loads((Path(__file__).parent / "benchmark_results.json").read_text())


@asynccontextmanager
async def lifespan(app: FastAPI):
    if initialize_gee():
        logger.info("Earth Engine ready.")
    else:
        logger.warning("Earth Engine credentials missing or invalid.")
    yield


app = FastAPI(
    title="GeoMiner API",
    description="Relative mineral prospectivity ranking from public satellite data",
    version="2.1.0",
    lifespan=lifespan,
)

# Production-safe CORS configuration: supports local dev, custom domain, and cloud preview domains
frontend_origins_raw = os.getenv("FRONTEND_ORIGINS", "")
frontend_origins = [o.strip() for o in frontend_origins_raw.split(",") if o.strip()]
if not frontend_origins:
    frontend_origins = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "https://localhost:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3001",
    ]

app.add_middleware(
    CORSMiddleware,
    allow_origins=frontend_origins,
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?$|https?://.*(vercel\.app|railway\.app|onrender\.com|geoclass|geominer).*",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Open Access Rate Limiting: IP-based sliding window to protect GEE quotas
rate_limit_enabled = os.getenv("RATE_LIMIT_ENABLED", "true").lower() in ("true", "1", "yes")
rate_limiter = IPRateLimiter(
    heavy_limit=int(os.getenv("RATE_LIMIT_HEAVY_PER_MIN", "20")),      # 20 targeting runs/min per IP
    general_limit=int(os.getenv("RATE_LIMIT_GENERAL_PER_MIN", "60")),  # 60 metadata queries/min per IP
    window_seconds=60
)
app.add_middleware(RateLimitMiddleware, limiter=rate_limiter, enabled=rate_limit_enabled)


MAX_AREA_HA = 50_000.0
MIN_AREA_HA = 100.0


class ExplorationRequest(BaseModel):
    geometry: Optional[Dict[str, Any]] = Field(None, description="GeoJSON Polygon or MultiPolygon")
    aoi: Optional[List[List[float]]] = Field(None, description="Outer ring as [[lon, lat], ...]")
    bbox: Optional[List[float]] = Field(None, description="[west, south, east, north]")
    commodity: str = Field("porphyry_cu_au", description="Deposit model key")
    start_date: date = Field(date(2024, 1, 1), description="First Sentinel-2 acquisition date")
    end_date: date = Field(date(2025, 1, 1), description="Day after the last acquisition date")
    mask_vegetation: bool = True
    exclude_mine_infrastructure: bool = True
    custom_weights: Optional[Dict[str, float]] = Field(None, description="Relative weight per evidence layer")
    top_percent: float = Field(5.0, ge=1, le=20, description="Share of scored ground to flag")
    min_area_ha: float = Field(2.0, ge=0.5, le=100, description="Smallest area to report")
    max_targets: int = Field(15, ge=1, le=40)


class InspectRequest(ExplorationRequest):
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)


class ValidationSplitRequest(BaseModel):
    """Ephemeral validation-data check; records are not persisted by this API."""
    features: List[Dict[str, Any]] = Field(..., description="GeoJSON occurrence/background features")


def _reject(message: str):
    raise HTTPException(status_code=422, detail=message)


def request_geometry(req: ExplorationRequest) -> Dict[str, Any]:
    """The requested area as validated GeoJSON. There is no default location."""
    if req.geometry:
        geometry = req.geometry
        if geometry.get("type") not in ("Polygon", "MultiPolygon"):
            _reject("The area must be a Polygon or MultiPolygon.")
    elif req.aoi and len(req.aoi) >= 3:
        ring = req.aoi if req.aoi[0] == req.aoi[-1] else req.aoi + [req.aoi[0]]
        geometry = {"type": "Polygon", "coordinates": [ring]}
    elif req.bbox and len(req.bbox) == 4:
        w, s, e, n = req.bbox
        geometry = {"type": "Polygon", "coordinates": [[[w, s], [e, s], [e, n], [w, n], [w, s]]]}
    else:
        _reject("No area was supplied. Send a geometry, aoi or bbox.")

    try:
        polygon = shape(geometry)
        if polygon.is_empty or not polygon.is_valid:
            _reject("The area outline crosses itself or is empty.")
        west, south, east, north = polygon.bounds
    except HTTPException:
        raise
    except Exception:
        _reject("The area coordinates could not be read.")
    if not all(map(math.isfinite, (west, south, east, north))) or west < -180 or east > 180 or south < -60 or north > 75:
        _reject("The area must lie between 60°S and 75°N, with longitude first in each coordinate pair.")

    km_per_deg = 111.32
    area_ha = polygon.area * km_per_deg ** 2 * math.cos(math.radians((south + north) / 2)) * 100
    if area_ha > MAX_AREA_HA:
        _reject(f"The area is {area_ha:,.0f} ha, which exceeds maximum of 50,000 ha (500 km²) per run. Draw a smaller one.")
    if max((east - west) * math.cos(math.radians((south + north) / 2)), north - south) * km_per_deg > 120:
        _reject("The area is more than 120 km across, which exceeds maximum extent per run. Draw a more compact one.")
    if area_ha < MIN_AREA_HA:
        _reject(f"The area is {area_ha:,.0f} ha. Draw at least 100 ha so there is enough ground to compare.")
    return geometry


def validate_settings(req: ExplorationRequest) -> None:
    if req.commodity not in COMMODITY_PROFILES:
        _reject("Unknown deposit model.")
    if req.end_date <= req.start_date:
        _reject("The end date must be after the start date.")
    if (req.end_date - req.start_date).days > 1100:
        _reject("Use a period of three years or less.")
    if req.start_date < date(2017, 3, 28):
        _reject("Sentinel-2 surface reflectance starts on 28 March 2017.")
    if req.custom_weights is not None:
        values = req.custom_weights.values()
        if set(req.custom_weights) - set(EVIDENCE):
            _reject("Custom weights must use known evidence layers.")
        if any(not math.isfinite(v) or v < 0 for v in values) or sum(values) <= 0:
            _reject("Custom weights must be zero or more, with at least one above zero.")


class RunCache:
    """Small in-memory cache. Tile URLs expire, so entries do too."""

    def __init__(self, size: int = 24, ttl_s: int = 3 * 3600):
        self.size, self.ttl, self.items, self.lock = size, ttl_s, OrderedDict(), Lock()

    def get(self, key: str):
        with self.lock:
            hit = self.items.get(key)
            if hit and time.time() - hit[0] < self.ttl:
                self.items.move_to_end(key)
                return hit[1]
            self.items.pop(key, None)

    def put(self, key: str, value: Any):
        with self.lock:
            self.items[key] = (time.time(), value)
            while len(self.items) > self.size:
                self.items.popitem(last=False)


analyses, responses = RunCache(), RunCache()


def _key(req: ExplorationRequest, geometry: Dict[str, Any], scoring_only: bool) -> str:
    drop = {"geometry", "aoi", "bbox", "lat", "lon"}
    if scoring_only:
        drop |= {"min_area_ha", "max_targets"}
    return json.dumps([geometry, req.model_dump(mode="json", exclude=drop)], sort_keys=True)


def get_analysis(req: ExplorationRequest) -> tuple[Analysis, Dict[str, Any]]:
    geometry = request_geometry(req)
    validate_settings(req)
    if not initialize_gee():
        raise HTTPException(status_code=503, detail="The satellite processing service is not connected.")
    key = _key(req, geometry, True)
    analysis = analyses.get(key)
    if analysis is None:
        analysis = Analysis(
            ee.Geometry(geometry, None, False), req.commodity, req.start_date.isoformat(), req.end_date.isoformat(),
            req.mask_vegetation, req.exclude_mine_infrastructure, req.custom_weights, req.top_percent)
        analyses.put(key, analysis)
    return analysis, geometry


def as_http_error(error: Exception) -> HTTPException:
    if isinstance(error, HTTPException):
        return error
    if isinstance(error, (NoDataError, ValueError)):
        return HTTPException(status_code=422, detail=str(error))
    logger.exception("Analysis failed")
    text = str(error).lower()
    if "too many" in text or "quota" in text or "restricted" in text or "concurren" in text:
        return HTTPException(status_code=503, detail="Earth Engine is at its processing limit. Wait a minute and run again.")
    if "timed out" in text or "memory" in text:
        return HTTPException(status_code=504, detail="This area took too long to process. Try a smaller area or a shorter period.")
    return HTTPException(status_code=500, detail="The analysis failed on the server. Run it again, and if it keeps failing try a different area.")


@app.get("/")
@app.get("/health")
@app.get("//health")
@app.get("/api/health")
def health_check():
    ready = initialize_gee()
    return {
        "status": "healthy" if ready else "degraded",
        "engine": f"GeoMiner {app.version}",
        "version": app.version,
        "gee_initialized": ready,
        "models": list(COMMODITY_PROFILES),
    }


@app.get("/api/deposit-models")
def get_deposit_models():
    return {"status": "success", "models": COMMODITY_PROFILES, "evidence": EVIDENCE, "groups": GROUPS}


@app.get("/api/methodology")
def get_methodology():
    return {
        "status": "success",
        "scope": "Relative ranking of surface indicators within one area. Not mineral identification, a probability or a drill recommendation.",
        "evidence": EVIDENCE,
        "benchmark": BENCHMARK,
        "validation_protocol": VALIDATION_PROTOCOL,
    }


@app.get("/api/baselines")
def get_public_baselines():
    """Public study configurations that have not been promoted to ML."""
    return {"status": "success", "baselines": PUBLIC_BASELINES}


@app.post("/api/validation/splits")
def preview_validation_splits(req: ValidationSplitRequest):
    """Check an occurrence inventory and return district-held-out splits. Nothing is stored."""
    errors = validate_occurrence_records(req.features)
    if errors:
        raise HTTPException(status_code=422, detail={"validation_errors": errors})
    return {
        "status": "success",
        "storage": "ephemeral; request data are not persisted",
        "splits": leave_one_district_out_splits(req.features),
    }


def layer_images(a: Analysis) -> Dict[str, tuple]:
    ramp = {"min": 0, "max": 1, "palette": HEAT_PALETTE}
    layers = {
        "score": (a.score, {"min": max(0.0, a.moderate - 0.35), "max": min(1.0, a.cutoff + 0.12), "palette": HEAT_PALETTE}),
        "true_color": (a.s2, reflectance_vis("true_color")),
        "swir_geology": (a.s2, reflectance_vis("swir_geology")),
        "hillshade": (a.structure["hillshade"], {"min": 60, "max": 255, "palette": ["#000000", "#ffffff"]}),
        "lineaments": (a.structure["lineaments"].selfMask(), {"palette": ["#00d5ff"]}),
        "masked_ground": (a.usable.unmask(0).Not().selfMask(), {"palette": ["#7a8594"]}),
        "mined": (a.masks["mined"].selfMask(), {"palette": ["#ff2d6f"]}),
    }
    for key in a.weights:
        layers[key] = (a.evidence.select(key), ramp)
    return layers


@app.post("/api/prospectivity")
def generate_prospectivity(req: ExplorationRequest):
    """Score the area, extract follow-up areas and return map layers."""
    geometry = request_geometry(req)
    validate_settings(req)
    key = _key(req, geometry, False)
    cached = responses.get(key)
    if cached:
        return cached
    limit = ORDINARY["limits"][req.commodity]
    try:
        a, _ = get_analysis(req)
        areas = extract_areas(a.score, a.evidence.select(list(a.weights)), a.raw.select(list(a.weights)), a.dem, a.masks["mined"], a.roi,
                              a.crs, a.cutoff, req.min_area_ha)
        jobs = {"areas": areas.getInfo}
        for name, (image, vis) in layer_images(a).items():
            jobs[f"tile:{name}"] = lambda image=image, vis=vis: get_map_tile_url(image.clip(a.roi), vis)
        got = parallel(jobs)
        described = describe_areas(got["areas"], a.weights, a.profile, a.cutoff,
                                   req.exclude_mine_infrastructure, req.max_targets, limit["index"])
    except Exception as error:
        raise as_http_error(error) from error

    warnings = list(a.warnings)
    if a.profile["experimental"]:
        warnings.insert(0, f"The {a.profile['name'].lower()} model is experimental. It has never been tested on known deposits.")
    if not described["targets"]:
        warnings.append("No follow-up area met the minimum size. Lower the minimum size or flag more ground.")
    # Below this the flagged ground cannot reach the footprint the check needs.
    checkable = a.area_ha * a.coverage["usable"] * req.top_percent / 100 >= MIN_FOOTPRINT_HA
    if not checkable:
        warnings.append("This area is too small to compare with ordinary ground. Outline a larger one, or flag more ground.")
    if req.custom_weights:
        warnings.append("The check against ordinary ground was set with the standard weights. With your own weights it is only a guide.")
    share = {k: round(100 * v, 1) for k, v in a.coverage.items()}
    result = {
        "status": "success",
        **described,
        "layers": {k.split(":", 1)[1]: v for k, v in got.items() if k.startswith("tile:")},
        "coverage": {
            "area_ha": round(a.area_ha, 1),
            "scored_pct": share["usable"],
            "vegetated_pct": share["vegetated"],
            "water_pct": share["water"],
            "built_or_crop_pct": share["built_or_crop"],
            "no_clear_view_pct": round(100 - share["clear"], 1),
            "mined_pct": share["mined"],
            "aster_pct": round(100 * a.aster_coverage, 1),
        },
        "warnings": warnings,
        "ordinary_check": {
            "stands_out": sum(t["stands_out"] for t in described["targets"]),
            "checkable": checkable, "min_footprint_ha": MIN_FOOTPRINT_HA,
            "limit": limit["index"], "reference_places": ORDINARY["places"],
            "test_places": limit["test_places"], "false_alarms": limit["false_alarms"],
            "experimental": a.profile["experimental"],
        },
        "run": {
            "engine_version": app.version,
            "generated_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "model": req.commodity,
            "model_name": a.profile["name"],
            "geometry": geometry,
            "start_date": req.start_date.isoformat(),
            "end_date": req.end_date.isoformat(),
            "scene_counts": a.scene_counts,
            "aster_used": a.aster_used,
            "weights": {k: round(v, 4) for k, v in a.weights.items()},
            "percentile_limits": {k: [round(x, 5) for x in v] for k, v in a.bounds.items()},
            "top_percent": req.top_percent,
            "score_cutoff": round(100 * a.cutoff, 1),
            "min_area_ha": req.min_area_ha,
            "mask_vegetation": req.mask_vegetation,
            "ndvi_limit": NDVI_LIMIT,
            "exclude_mines": req.exclude_mine_infrastructure,
            "grid": {"crs": a.crs, "scale_m": GRID_M},
            "reference_buffer_m": REFERENCE_BUFFER_M,
        },
    }
    responses.put(key, result)
    return result


@app.post("/api/inspect")
def inspect_point(req: InspectRequest):
    """Every measured value at one location, for checking a result by hand."""
    try:
        a, _ = get_analysis(req)
        stack = ee.Image.cat([
            a.score, a.evidence.regexpRename("^", "e_"), a.raw.regexpRename("^", "r_"),
            a.s2.regexpRename("^", "s_"), a.dem.rename("elevation_m"), a.usable.unmask(0).rename("usable"),
        ])
        point = ee.Geometry.Point([req.lon, req.lat])
        with EE_SLOTS:
            inside, flat = ee.List([
                a.roi.contains(point, 10),
                stack.reduceRegion(ee.Reducer.first(), point, GRID_M, a.crs),
            ]).getInfo()
    except Exception as error:
        raise as_http_error(error) from error
    if not inside:
        _reject("That point is outside the analysed area.")

    def part(prefix: str, digits: int, factor: float = 1):
        return {k[2:]: None if v is None else round(v * factor, digits) for k, v in flat.items() if k.startswith(prefix)}

    score = flat.get("score")
    return {
        "lat": req.lat, "lon": req.lon,
        "scored": bool(flat.get("usable")) and score is not None,
        "score": None if score is None else round(100 * score, 1),
        "elevation_m": None if flat.get("elevation_m") is None else round(flat["elevation_m"]),
        "reflectance": part("s_", 4),
        "evidence": part("e_", 0, 100),
        "raw": part("r_", 3),
    }


@app.post("/api/export/geotiff")
def export_geotiff(req: ExplorationRequest):
    """Temporary Earth Engine link to the score and evidence as Float32 bands."""
    try:
        a, _ = get_analysis(req)
        image = ee.Image.cat([a.score, a.evidence]).toFloat().clip(a.roi)
        with EE_SLOTS:
            url = image.getDownloadURL({
                "name": f"geominer_{req.commodity}", "region": a.roi, "crs": a.crs, "scale": GRID_M,
                "format": "GEO_TIFF", "filePerBand": False})
    except Exception as error:
        raise as_http_error(error) from error
    return {"url": url, "bands": ["score", *a.weights], "crs": a.crs, "scale_m": GRID_M}
