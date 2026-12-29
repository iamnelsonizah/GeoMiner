"""Surface-mineral indicators from Sentinel-2 and ASTER.

Sentinel-2 has one band across the 2.0-2.3 um region, so it can show that
hydroxyl-bearing minerals may be present but not which ones. ASTER has five
bands there plus thermal bands, which is what allows sericite, advanced
argillic, propylitic and silica responses to be separated.
"""
from typing import Any, Dict

import ee

NDVI_LIMIT = 0.30

S2_INDICES = {
    # Al-OH absorption near 2.2 um lowers B12 relative to B11
    "hydroxyl_clay": "b('B11') / b('B12')",
    # Fe3+ charge transfer absorbs blue
    "ferric_iron": "b('B4') / b('B2')",
    "ferrous_iron": "b('B12') / b('B8') + b('B3') / b('B4')",
    "gossan_index": "b('B11') / b('B4')",
}

ASTER_INDICES = {
    # 2.20 um (B6) absorption: sericite, muscovite, illite, smectite
    "sericite": "(b('B05') + b('B07')) / b('B06')",
    # 2.16 um (B5) absorption: alunite, kaolinite, pyrophyllite
    "advanced_argillic": "(b('B04') + b('B06')) / b('B05')",
    # 2.33 um (B8) absorption: chlorite, epidote, carbonate
    "propylitic": "(b('B07') + b('B09')) / b('B08')",
    # Quartz reststrahlen feature (Ninomiya quartz index)
    "silica": "(b('B11') * b('B11')) / (b('B10') * b('B12'))",
}

_ASTER_BANDS = ["B01", "B04", "B05", "B06", "B07", "B08", "B09", "B10", "B11", "B12"]


def _stack(image: ee.Image, formulas: Dict[str, str]) -> ee.Image:
    return ee.Image.cat([image.expression(f).rename(name) for name, f in formulas.items()])


def compute_s2_indices(s2: ee.Image) -> ee.Image:
    """Ratio stack. A multiplicative terrain factor cancels in every ratio, so
    no separate illumination correction is applied."""
    return _stack(s2.updateMask(s2.reduce(ee.Reducer.min()).gt(0)), S2_INDICES)


def exposed_ground_mask(s2: ee.Image) -> ee.Image:
    return s2.normalizedDifference(["B8", "B4"]).lt(NDVI_LIMIT).rename("exposed")


def _aster_scene_indices(scene: ee.Image) -> ee.Image:
    dn = scene.select(_ASTER_BANDS)
    # Gains differ between scenes, so DN ratios are not comparable without this.
    gains = ee.Image.constant([ee.Number(scene.get(f"GAIN_COEFFICIENT_{b}")) for b in _ASTER_BANDS])
    radiance = dn.subtract(1).multiply(gains).rename(_ASTER_BANDS)
    # Snow test needs reflectance-like units: divide by band solar irradiance.
    green = radiance.select("B01").divide(1848.0)
    swir = radiance.select("B04").divide(225.4)
    snow = green.subtract(swir).divide(green.add(swir)).gt(0.4)
    valid = dn.reduce(ee.Reducer.min()).gt(1).And(snow.Not())
    return _stack(radiance.updateMask(valid), ASTER_INDICES).toFloat()


def compute_aster_indices(collection: ee.ImageCollection) -> ee.Image:
    """Per-scene ratios, then the median through time."""
    return ee.ImageCollection(collection.map(_aster_scene_indices)).median()


def reflectance_vis(name: str) -> Dict[str, Any]:
    return {
        "true_color": {"bands": ["B4", "B3", "B2"], "min": 0.02, "max": 0.40, "gamma": 1.3},
        "swir_geology": {"bands": ["B12", "B11", "B8"], "min": 0.05, "max": 0.55, "gamma": 1.2},
    }[name]
