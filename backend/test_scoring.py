"""Offline tests for the ranking arithmetic. No Earth Engine access needed."""
import unittest

from prospectivity_model import (
    ASTER_KEYS, COMMODITY_PROFILES, EVIDENCE, bounds_from_stats, describe_areas, resolve_weights,
    tier_for, weight_sensitivity,
)
from structural_service import ANGLES, LINE_LENGTH_PX, line_weights, utm_crs


def polygon(score, area=5.0, mined=0.0, **evidence):
    ring = [[0, 0], [3, 0], [3, 3], [2, 3], [2, 1], [1, 1], [1, 3], [0, 3], [0, 0]]
    return {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [ring]},
            "properties": {"score": score, "area_ha": area, "mined_fraction": mined, "elevation_m": None, **evidence}}


W = {"sericite": 0.6, "ferric_iron": 0.4}
P = {"name": "Test"}


class ScoringTests(unittest.TestCase):
    def test_profiles_use_known_layers_and_sum_to_one(self):
        for profile in COMMODITY_PROFILES.values():
            self.assertLessEqual(set(profile["weights"]), set(EVIDENCE))
            self.assertAlmostEqual(sum(profile["weights"].values()), 1)

    def test_missing_aster_keeps_alteration_group_weight(self):
        for profile in COMMODITY_PROFILES.values():
            weights = resolve_weights(profile["weights"], False)
            self.assertFalse(set(weights) & ASTER_KEYS)
            before = sum(v for k, v in profile["weights"].items() if EVIDENCE[k]["group"] == "alteration")
            after = sum(v for k, v in weights.items() if EVIDENCE[k]["group"] == "alteration")
            self.assertAlmostEqual(before, after)

    def test_missing_statistics_raise_instead_of_defaulting(self):
        with self.assertRaises(ValueError):
            bounds_from_stats({"sericite_p2": None, "sericite_p98": 2}, ["sericite"])

    def test_missing_elevation_stays_missing(self):
        out = describe_areas({"features": [polygon(0.7, sericite=0.7, ferric_iron=0.7)]}, W, P, 0.6, True, 5)
        self.assertIsNone(out["targets"][0]["elevation_m"])

    def test_incomplete_area_is_dropped(self):
        out = describe_areas({"features": [polygon(0.7, sericite=0.7, ferric_iron=None)]}, W, P, 0.6, True, 5)
        self.assertEqual(out["targets"], [])

    def test_point_lies_inside_concave_area(self):
        from shapely.geometry import Point, shape
        feature = polygon(0.7, sericite=0.7, ferric_iron=0.7)
        lat, lon = describe_areas({"features": [feature]}, W, P, 0.6, True, 5)["targets"][0]["point"]
        self.assertTrue(shape(feature["geometry"]).contains(Point(lon, lat)))

    def test_mined_areas_are_separated_and_order_is_by_score(self):
        rows = [polygon(0.7, sericite=0.7, ferric_iron=0.7), polygon(0.9, mined=0.5, sericite=0.9, ferric_iron=0.9),
                polygon(0.8, sericite=0.8, ferric_iron=0.8)]
        out = describe_areas({"features": rows}, W, P, 0.6, True, 5)
        self.assertEqual([t["score"] for t in out["targets"]], [80.0, 70.0])
        self.assertEqual(len(out["excluded_targets"]), 1)
        self.assertEqual(len(describe_areas({"features": rows}, W, P, 0.6, False, 5)["targets"]), 3)

    def test_contributions_add_up_to_score(self):
        t = describe_areas({"features": [polygon(0.72, sericite=0.8, ferric_iron=0.6)]}, W, P, 0.6, True, 5)["targets"][0]
        self.assertAlmostEqual(sum(t["contributions"].values()), t["score"], places=0)

    def test_sensitivity_range(self):
        same = weight_sensitivity({"sericite": 0.7, "ferric_iron": 0.7}, W, 0.6)
        self.assertEqual((same["score_low"], same["score_high"], same["stability_pct"]), (70.0, 70.0, 100))
        mixed = weight_sensitivity({"sericite": 1.0, "ferric_iron": 0.0}, W, 0.6)
        self.assertLess(mixed["score_low"], 60)
        self.assertGreater(mixed["score_high"], 60)

    def test_tiers_need_the_leading_group(self):
        self.assertEqual(tier_for({"alteration": 0.8, "iron": 0.7}, W, 95)[0], 1)
        self.assertEqual(tier_for({"alteration": 0.8, "iron": 0.7}, W, 50)[0], 2)
        self.assertEqual(tier_for({"alteration": 0.8, "iron": 0.2}, W, 95)[0], 2)
        self.assertEqual(tier_for({"alteration": 0.2, "iron": 0.9}, W, 95)[0], 3)


class StructureTests(unittest.TestCase):
    def test_line_kernels_are_straight_and_full_length(self):
        for angle in ANGLES:
            grid = line_weights(angle)
            self.assertEqual(sum(map(sum, grid)), LINE_LENGTH_PX)
            self.assertEqual(grid[LINE_LENGTH_PX // 2][LINE_LENGTH_PX // 2], 1)

    def test_utm_zone(self):
        self.assertEqual(utm_crs(-69.6, -28.5), "EPSG:32719")
        self.assertEqual(utm_crs(180, 10), "EPSG:32660")


if __name__ == "__main__":
    unittest.main()
