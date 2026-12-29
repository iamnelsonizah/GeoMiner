"""Lineaments from a digital surface model.

Every step runs on a fixed metric grid. Pixel-sized kernels evaluated at the
map's display zoom would otherwise give a different answer at each zoom level.
"""
import math
from typing import Dict, List

import ee

GRID_M = 30                  # analysis grid for scoring and polygons
LINE_GRID_M = 60             # lineaments are regional features; 60 m is enough
DENSITY_GRID_M = 240
LINE_LENGTH_PX = 11          # about 660 m
LINE_CONTINUITY = 0.80       # share of the line that must be edge pixels
DENSITY_RADIUS_M = 1000
ANGLES = [0, 22.5, 45, 67.5, 90, 112.5, 135, 157.5]


def utm_crs(lon: float, lat: float) -> str:
    zone = min(60, max(1, int((lon + 180) // 6) + 1))
    return f"EPSG:{(32600 if lat >= 0 else 32700) + zone}"


def line_weights(angle_deg: float, size: int = LINE_LENGTH_PX) -> List[List[int]]:
    """Rasterised line through the centre of a size x size window."""
    half = size // 2
    grid = [[0] * size for _ in range(size)]
    dx, dy = math.cos(math.radians(angle_deg)), math.sin(math.radians(angle_deg))
    step = max(abs(dx), abs(dy))
    for i in range(-half, half + 1):
        grid[half - round(i * dy / step)][half + round(i * dx / step)] = 1
    return grid


def extract_lineaments(dem: ee.Image, crs: str) -> Dict[str, ee.Image]:
    """Straight, continuous terrain breaks, and where differing trends meet.

    Slope alone is not a lineament: edges are found on shaded relief and kept
    only where they stay continuous along a straight line. Roads, ridgelines,
    benches and bedding also pass this test, so these are not mapped faults.
    """
    def fix(image: ee.Image) -> ee.Image:
        return image.reproject(crs=crs, scale=LINE_GRID_M)

    grid_dem = fix(dem.resample("bilinear"))
    # Two perpendicular lights between them reveal every trend.
    edges = ee.Image(0)
    for azimuth in (315, 45):
        shade = ee.Terrain.hillshade(grid_dem, azimuth, 40)
        edges = edges.Or(ee.Algorithms.CannyEdgeDetector(shade, 25, 1).gt(0).unmask(0))
    edges = fix(edges.toFloat())

    responses = [
        edges.convolve(ee.Kernel.fixed(LINE_LENGTH_PX, LINE_LENGTH_PX, line_weights(angle), normalize=True))
        .addBands(ee.Image.constant([math.cos(math.radians(2 * angle)), math.sin(math.radians(2 * angle))]))
        .rename(["fit", "cos2", "sin2"]).toFloat()
        for angle in ANGLES
    ]
    best = ee.ImageCollection(responses).qualityMosaic("fit")
    lines = best.select("fit").gte(LINE_CONTINUITY).And(edges.gt(0)).rename("lineaments")

    # Doubling the angle makes 0 and 180 degrees the same trend. Averaging to a
    # coarse grid first gives the same 1 km means at a fraction of the cost.
    parts = fix(ee.Image.cat([lines.toFloat(), best.select(["cos2", "sin2"]).multiply(lines)]).rename(["n", "c", "s"]))
    cells = parts.reduceResolution(ee.Reducer.mean(), maxPixels=64).reproject(crs=crs, scale=DENSITY_GRID_M)
    local = (
        cells.convolve(ee.Kernel.circle(DENSITY_RADIUS_M, "meters"))
        .reproject(crs=crs, scale=DENSITY_GRID_M).resample("bilinear")
    )
    density = local.select("n").multiply(1000.0 / LINE_GRID_M).rename("lineament_density")
    # 0 where nearby lines are parallel, equal to density where trends are mixed
    aligned = local.select("c").hypot(local.select("s"))
    intersections = density.subtract(aligned.multiply(1000.0 / LINE_GRID_M)).max(0).rename("lineament_intersections")

    return {
        "lineaments": fix(lines),
        "lineament_density": density,
        "lineament_intersections": intersections,
        "hillshade": ee.Terrain.hillshade(dem, 315, 45).rename("hillshade"),
    }
