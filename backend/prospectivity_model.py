"""Weighted-evidence ranking and follow-up area extraction."""
from __future__ import annotations

import logging
import random
from typing import Any, Dict, List, Optional, Sequence, Tuple

import ee
from shapely.geometry import shape

from structural_service import GRID_M

logger = logging.getLogger("prospectivity_model")

EVIDENCE: Dict[str, Dict[str, str]] = {
    "sericite": {
        "name": "Sericite / illite", "group": "alteration", "source": "ASTER", "formula": "(B5 + B7) / B6",
        "meaning": "Al-OH absorption at 2.20 µm. Typical of phyllic alteration, but also of muscovite schist and clay soils."},
    "advanced_argillic": {
        "name": "Alunite / kaolinite", "group": "alteration", "source": "ASTER", "formula": "(B4 + B6) / B5",
        "meaning": "Absorption at 2.16 µm. Typical of advanced argillic alteration, but also of deep tropical weathering."},
    "propylitic": {
        "name": "Chlorite / epidote / carbonate", "group": "alteration", "source": "ASTER", "formula": "(B7 + B9) / B8",
        "meaning": "Mg-OH and carbonate absorption at 2.33 µm. Typical of propylitic halos, but also of limestone and mafic rock."},
    "silica": {
        "name": "Quartz / silica", "group": "alteration", "source": "ASTER thermal", "formula": "B11² / (B10 × B12)",
        "meaning": "Quartz emissivity feature at 8–9 µm. Responds to silicification and equally to quartz sand or sandstone. 90 m pixels."},
    "hydroxyl_clay": {
        "name": "Hydroxyl minerals (undivided)", "group": "alteration", "source": "Sentinel-2", "formula": "B11 / B12",
        "meaning": "Clay, mica or carbonate may be present. Sentinel-2 cannot tell which. Dry vegetation also raises it."},
    "ferric_iron": {
        "name": "Ferric iron oxides", "group": "iron", "source": "Sentinel-2", "formula": "B4 / B2",
        "meaning": "Hematite, goethite or jarosite staining. Red beds and laterite respond as strongly as leached caps."},
    "gossan_index": {
        "name": "Oxidised / gossan response", "group": "iron", "source": "Sentinel-2", "formula": "B11 / B4",
        "meaning": "High SWIR relative to red, as in goethitic gossan. Many dark oxidised rocks look alike."},
    "ferrous_iron": {
        "name": "Ferrous iron silicates", "group": "iron", "source": "Sentinel-2", "formula": "B12 / B8 + B3 / B4",
        "meaning": "Fe²⁺-bearing silicates such as chlorite, amphibole and pyroxene."},
    "lineament_density": {
        "name": "Lineament density", "group": "structure", "source": "Copernicus GLO-30", "formula": "line length per km², 1 km radius",
        "meaning": "Straight terrain breaks. May follow faults, but also ridges, bedding and roads."},
    "lineament_intersections": {
        "name": "Lineament trend mixing", "group": "structure", "source": "Copernicus GLO-30", "formula": "density × (1 − alignment), 1 km radius",
        "meaning": "High where lineaments of different trend occur together. Not a mapped fault intersection."},
}

GROUPS = {"alteration": "Alteration", "iron": "Iron oxides", "structure": "Structure"}

COMMODITY_PROFILES: Dict[str, Dict[str, Any]] = {
    "porphyry_cu_au": {
        "name": "Porphyry copper", "elements": "Cu-Mo-Au",
        "description": "Large intrusion-centred systems: sericite and clay alteration with an oxidised, iron-stained cap.",
        "look_for": "A broad sericite zone with iron oxides, ideally passing outward to chlorite and epidote.",
        "limits": "Pre-mineral cover, forest and snow hide the signal.",
        "weights": {"advanced_argillic": 0.30, "sericite": 0.20, "hydroxyl_clay": 0.20, "ferric_iron": 0.15,
                    "gossan_index": 0.05, "lineament_density": 0.05, "lineament_intersections": 0.05}},
    "epithermal_au": {
        "name": "Epithermal gold", "elements": "Au-Ag",
        "description": "Shallow volcanic-hosted veins and breccias with alunite–kaolinite alteration and silica.",
        "look_for": "Alunite–kaolinite around resistant silica, along a structural trend.",
        "limits": "Low-sulfidation veins are often narrower than one pixel.",
        "weights": {"advanced_argillic": 0.35, "sericite": 0.10, "silica": 0.15, "hydroxyl_clay": 0.15,
                    "ferric_iron": 0.15, "lineament_density": 0.05, "lineament_intersections": 0.05}},
    "lithium_pegmatite": {
        "name": "Lithium pegmatite", "elements": "Li-Cs-Ta",
        "description": "Evolved granitic dykes, mapped indirectly through mica, quartz and structure.",
        "look_for": "Mica and quartz responses aligned with lineaments near a granite margin.",
        "limits": "Spodumene has no diagnostic feature in these bands. Dykes are usually narrower than a pixel. Weakest of the five models.",
        "weights": {"sericite": 0.40, "silica": 0.25, "hydroxyl_clay": 0.15,
                    "lineament_density": 0.10, "lineament_intersections": 0.10}},
    "iron_gossan": {
        "name": "Iron oxide", "elements": "Fe",
        "description": "Iron formation, hematite–goethite outcrop and gossan over oxidised sulfides.",
        "look_for": "Strong, continuous ferric response that follows bedding or structure.",
        "limits": "Laterite, red soils and ferricrete give the same response. Magnetite is dark and may be missed.",
        "weights": {"ferric_iron": 0.55, "gossan_index": 0.30, "ferrous_iron": 0.05,
                    "lineament_density": 0.05, "lineament_intersections": 0.05}},
    "vms_base_metals": {
        "name": "Volcanogenic massive sulfide", "elements": "Cu-Zn-Pb",
        "description": "Seafloor sulfide lenses with sericite–chlorite footwall alteration and gossan.",
        "look_for": "Gossan next to sericite and chlorite in volcanic rocks.",
        "limits": "Lenses are small and commonly buried. Metamorphic mica and chlorite mimic the footwall.",
        "weights": {"sericite": 0.25, "propylitic": 0.15, "hydroxyl_clay": 0.10, "ferric_iron": 0.25,
                    "gossan_index": 0.15, "lineament_density": 0.05, "lineament_intersections": 0.05}},
}

ASTER_KEYS = {"sericite", "advanced_argillic", "propylitic", "silica"}
SUPPORT_LEVEL = 0.60
HEAT_PALETTE = ["#1b0c41", "#781c6d", "#cf4446", "#fb9b06", "#fcffa4"]


def resolve_weights(weights: Dict[str, float], aster_available: bool) -> Dict[str, float]:
    """Drop unavailable layers and keep each evidence group's total weight."""
    active = {k: float(v) for k, v in weights.items() if v > 0 and (aster_available or k not in ASTER_KEYS)}
    lost = sum(v for k, v in weights.items() if v > 0 and k not in active)
    if lost and not any(EVIDENCE[k]["group"] == "alteration" for k in active):
        active["hydroxyl_clay"] = lost
    elif lost:
        peers = {k: v for k, v in active.items() if EVIDENCE[k]["group"] == "alteration"}
        total_peers = sum(peers.values())
        for k, v in peers.items():
            active[k] = v + lost * v / total_peers
    total = sum(active.values())
    if total <= 0:
        raise ValueError("At least one evidence weight must be above zero.")
    return {k: v / total for k, v in active.items()}


def score_from_evidence(evidence: Dict[str, float], weights: Dict[str, float]) -> float:
    total = sum(weights.values())
    return sum(evidence[k] * w for k, w in weights.items()) / total


def weight_sensitivity(evidence: Dict[str, float], weights: Dict[str, float], cutoff: float,
                       spread: float = 0.30, runs: int = 400) -> Dict[str, float]:
    """Re-score with every weight varied independently by up to +/- spread."""
    rng = random.Random(42)
    scores = sorted(
        score_from_evidence(evidence, {k: w * rng.uniform(1 - spread, 1 + spread) for k, w in weights.items()})
        for _ in range(runs)
    )
    return {
        "score_low": round(100 * scores[int(0.05 * runs)], 1),
        "score_high": round(100 * scores[int(0.95 * runs) - 1], 1),
        "stability_pct": round(100 * sum(s >= cutoff for s in scores) / runs),
    }


def group_support(evidence: Dict[str, float], weights: Dict[str, float]) -> Dict[str, float]:
    out: Dict[str, float] = {}
    for group in GROUPS:
        keys = [k for k in weights if EVIDENCE[k]["group"] == group]
        total = sum(weights[k] for k in keys)
        if total > 0:
            out[group] = sum(evidence[k] * weights[k] for k in keys) / total
    return out


def tier_for(support: Dict[str, float], weights: Dict[str, float], stability_pct: float) -> Tuple[int, List[str]]:
    """Tier reflects agreement between evidence groups, not rank position.

    1: the model's leading group and a second group both respond, and the area
       survives most changes to the weights. 2: the leading group responds.
    3: carried by secondary evidence.
    """
    agreeing = [g for g, v in support.items() if v >= SUPPORT_LEVEL]
    lead = max(support, key=lambda g: sum(w for k, w in weights.items() if EVIDENCE[k]["group"] == g))
    if lead not in agreeing:
        return 3, agreeing
    return (1 if len(agreeing) >= 2 and stability_pct >= 80 else 2), agreeing


def normalise(stack: ee.Image, bounds: Dict[str, Tuple[float, float]]) -> ee.Image:
    bands = []
    for key, (low, high) in bounds.items():
        bands.append(stack.select(key).subtract(low).divide(high - low).clamp(0, 1).rename(key))
    return ee.Image.cat(bands)


def bounds_from_stats(stats: Dict[str, Any], keys: Sequence[str]) -> Dict[str, Tuple[float, float]]:
    """2nd-98th percentile limits. Missing statistics are an error, never a default."""
    out = {}
    for key in keys:
        low, high = stats.get(f"{key}_p2"), stats.get(f"{key}_p98")
        if low is None or high is None:
            raise ValueError(f"No usable data for '{EVIDENCE[key]['name']}' in this area.")
        # A flat layer carries no information; widen so it scores 0 rather than noise.
        out[key] = (float(low), max(float(high), float(low) + 1e-3))
    return out


def smooth(evidence: ee.Image) -> ee.Image:
    """Remove single-pixel speckle. Done before fusion so that an area's score
    is exactly the weighted sum of the evidence reported for it."""
    return evidence.focalMean(45, "circle", "meters").rename(evidence.bandNames()).updateMask(evidence.mask())


def fuse(evidence: ee.Image, weights: Dict[str, float]) -> ee.Image:
    score = ee.Image(0)
    for key, weight in weights.items():
        score = score.add(evidence.select(key).multiply(weight))
    return score.rename("score")


def extract_areas(score: ee.Image, evidence: ee.Image, dem: ee.Image, mined: ee.Image, roi: ee.Geometry,
                  crs: str, cutoff: float, min_area_ha: float) -> ee.FeatureCollection:
    zones = score.gte(cutoff).selfMask().toInt().rename("zone")
    polygons = zones.reduceToVectors(
        geometry=roi, crs=crs, scale=GRID_M, geometryType="polygon", eightConnected=False,
        labelProperty="zone", maxPixels=1e8, tileScale=2)
    sized = polygons.map(lambda f: f.set("area_ha", f.geometry().area(10).divide(1e4)))
    kept = sized.filter(ee.Filter.gte("area_ha", min_area_ha)).limit(300, "area_ha", False)
    metrics = ee.Image.cat([score, evidence, dem.rename("elevation_m"), mined.rename("mined_fraction")])
    return metrics.reduceRegions(collection=kept, reducer=ee.Reducer.mean(), crs=crs, scale=GRID_M, tileScale=2)


def describe_areas(collection: Dict[str, Any], weights: Dict[str, float], profile: Dict[str, Any], cutoff: float,
                   exclude_mined: bool, max_targets: int, mined_limit: float = 0.20) -> Dict[str, Any]:
    """Turn raw polygons into ranked areas. Incomplete polygons are dropped."""
    rows = []
    for feature in collection.get("features", []):
        p = feature["properties"]
        evidence = {k: p.get(k) for k in weights}
        if p.get("score") is None or any(v is None for v in evidence.values()):
            continue
        rows.append((float(p["score"]), feature, evidence))
    rows.sort(key=lambda r: (-r[0], -r[1]["properties"]["area_ha"]))

    ranked, excluded, features = [], [], []
    for score, feature, evidence in rows:
        p = feature["properties"]
        mined = float(p.get("mined_fraction") or 0)
        is_mined = exclude_mined and mined >= mined_limit
        if not is_mined and len(ranked) >= max_targets:
            continue
        if is_mined and len(excluded) >= max_targets:
            continue
        support = group_support(evidence, weights)
        sensitivity = weight_sensitivity(evidence, weights, cutoff)
        tier, agreeing = tier_for(support, weights, sensitivity["stability_pct"])
        # Unlike a centroid, this always falls inside the polygon.
        point = shape(feature["geometry"]).representative_point()
        elevation = p.get("elevation_m")
        item = {
            "target_id": f"EXC-{len(excluded) + 1:02d}" if is_mined else f"A{len(ranked) + 1:02d}",
            "rank": None if is_mined else len(ranked) + 1,
            "tier": tier,
            "score": round(100 * score, 1),
            "area_ha": round(float(p["area_ha"]), 1),
            "elevation_m": None if elevation is None else round(float(elevation)),
            "point": [round(point.y, 5), round(point.x, 5)],
            "evidence": {k: round(100 * v) for k, v in evidence.items()},
            "contributions": {k: round(100 * evidence[k] * w, 1) for k, w in weights.items()},
            "group_support": {k: round(100 * v) for k, v in support.items()},
            "agreeing_groups": agreeing,
            "mined_overlap_pct": round(100 * mined),
            "model": profile["name"],
            **sensitivity,
        }
        if is_mined:
            excluded.append(item)
        else:
            ranked.append(item)
            features.append({"type": "Feature", "id": item["target_id"], "geometry": feature["geometry"], "properties": item})
    return {"targets": ranked, "excluded_targets": excluded,
            "geojson": {"type": "FeatureCollection", "features": features}}
