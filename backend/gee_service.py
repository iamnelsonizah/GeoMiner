import os
import logging
import base64
from typing import Any, Dict
import ee
from dotenv import load_dotenv

load_dotenv()

logger = logging.getLogger(__name__)

# GEE Global state tracker
gee_initialized = False

def initialize_gee() -> bool:
    """
    Initializes Google Earth Engine using service account JSON key,
    or falls back to default system credentials.
    """
    global gee_initialized
    if gee_initialized:
        return True

    project_id = os.getenv("GEE_PROJECT")
    sa_email = os.getenv("GEE_SERVICE_ACCOUNT")
    key_file = os.getenv("GEE_KEY_FILE", "credentials.json")
    key_data = os.getenv("GEE_SERVICE_ACCOUNT_JSON")
    key_data_b64 = os.getenv("GEE_SERVICE_ACCOUNT_JSON_B64")

    base_dir = os.path.dirname(os.path.abspath(__file__))
    key_path = os.path.join(base_dir, key_file)

    try:
        if key_data_b64 and not key_data:
            key_data = base64.b64decode(key_data_b64).decode("utf-8")

        if key_data:
            logger.info("Initializing Earth Engine with Service Account JSON from environment.")
            credentials = ee.ServiceAccountCredentials(sa_email or None, key_data=key_data)
            ee.Initialize(credentials, project=project_id)
            gee_initialized = True
            logger.info("Earth Engine initialized successfully via environment credentials.")
            return True

        if sa_email and os.path.exists(key_path):
            logger.info(f"Initializing Earth Engine with Service Account: {sa_email}")
            credentials = ee.ServiceAccountCredentials(sa_email, key_path)
            ee.Initialize(credentials, project=project_id)
            gee_initialized = True
            logger.info("Earth Engine initialized successfully via Service Account.")
            return True

        default_key_path = os.path.join(base_dir, "credentials.json")
        if os.path.exists(default_key_path):
            logger.info("Initializing Earth Engine with default credentials.json file...")
            credentials = ee.ServiceAccountCredentials("", default_key_path)
            ee.Initialize(credentials, project=project_id)
            gee_initialized = True
            logger.info("Earth Engine initialized successfully via credentials.json.")
            return True

        logger.info("No service account credentials file found. Trying Default Credentials...")
        ee.Initialize(project=project_id)
        gee_initialized = True
        logger.info("Earth Engine initialized successfully via Default Credentials.")
        return True

    except Exception as e:
        logger.warning(f"Failed to initialize Earth Engine: {e}")
        return False


DEFAULT_CLEAR_THRESHOLD = 0.60


def _scale_reflectance(image: ee.Image) -> ee.Image:
    """Mask cloud, shadow and snow, then convert DN to reflectance."""
    clear = image.select("cs_cdf").gte(DEFAULT_CLEAR_THRESHOLD)
    scl = image.select("SCL")
    # 1 saturated/defective, 3 cloud shadow, 11 snow/ice
    usable = clear.And(scl.neq(1)).And(scl.neq(3)).And(scl.neq(11))
    return image.select(["B2", "B3", "B4", "B8", "B11", "B12"]).updateMask(usable).divide(10000)


def get_s2_collection(region: ee.Geometry, start_date: str, end_date: str) -> ee.ImageCollection:
    """Sentinel-2 SR scenes linked to Cloud Score+ per-pixel clarity."""
    clarity = ee.ImageCollection("GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED")
    return (
        ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
        .filterBounds(region)
        .filterDate(start_date, end_date)
        .filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 40))
        .linkCollection(clarity, ["cs_cdf"])
    )


def get_s2_composite(collection: ee.ImageCollection) -> ee.Image:
    """Median of clear observations. Not clipped: kernels need the surroundings."""
    return collection.map(_scale_reflectance).median()


def get_aster_collection(region: ee.Geometry) -> ee.ImageCollection:
    """Daytime ASTER scenes from before the SWIR detectors failed (April 2008)."""
    return (
        ee.ImageCollection("ASTER/AST_L1T_003")
        .filterBounds(region)
        .filterDate("2000-03-01", "2008-04-01")
        .filter(ee.Filter.lt("CLOUDCOVER", 15))
        .filter(ee.Filter.And(*[
            ee.Filter.listContains("ORIGINAL_BANDS_PRESENT", b)
            for b in ("B01", "B04", "B05", "B06", "B07", "B08", "B09", "B10", "B11", "B12")
        ]))
        .limit(40, "CLOUDCOVER")
    )


def get_dem(region: ee.Geometry) -> ee.Image:
    """Copernicus GLO-30 surface model, mosaicked with its native 30 m grid."""
    tiles = ee.ImageCollection("COPERNICUS/DEM/GLO30_2024_1").filterBounds(region).select("DEM")
    return tiles.mosaic().setDefaultProjection(tiles.first().projection()).rename("DEM")


def get_land_masks(s2: ee.Image) -> Dict[str, ee.Image]:
    """Ground that cannot carry a bedrock signal, and known mine footprints."""
    cover = ee.ImageCollection("ESA/WorldCover/v200").first().select("Map")
    mndwi = s2.normalizedDifference(["B3", "B11"])
    water = cover.eq(80).Or(mndwi.gt(0.05)).unmask(0)
    # Maus et al. (2022): mine polygons digitised from high-resolution imagery.
    mines = ee.FeatureCollection("projects/sat-io/open-datasets/global-mining/global_mining_polygons")
    mined = ee.Image(0).byte().paint(mines, 1)
    return {
        "water": water.rename("water"),
        "built_or_crop": cover.eq(50).Or(cover.eq(40)).unmask(0).rename("built_or_crop"),
        "mined": mined.rename("mined"),
    }


def get_map_tile_url(image: ee.Image, vis_params: Dict[str, Any]) -> str:
    """XYZ tile template for an Earth Engine image."""
    return ee.Image(image).getMapId(vis_params)["tile_fetcher"].url_format
