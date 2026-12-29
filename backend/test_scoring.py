"""Offline tests for the ranking arithmetic. No Earth Engine access needed."""
import unittest

from prospectivity_model import (
    ASTER_KEYS, COMMODITY_PROFILES, EVIDENCE, bounds_from_stats, describe_areas, resolve_weights,
    against_ordinary, combined_rank, tier_for, weight_sensitivity, ORDINARY,
)
from structural_service import ANGLES, LINE_LENGTH_PX, line_weights, utm_crs


def polygon(score, area=50.0, mined=0.0, **evidence):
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
        out = describe_areas({"features": [polygon(0.7, sericite=0.7, ferric_iron=0.7)]}, W, P, 0.6, True, 5, 50)
        self.assertIsNone(out["targets"][0]["elevation_m"])

    def test_incomplete_area_is_dropped(self):
        out = describe_areas({"features": [polygon(0.7, sericite=0.7, ferric_iron=None)]}, W, P, 0.6, True, 5, 50)
        self.assertEqual(out["targets"], [])

    def test_point_lies_inside_concave_area(self):
        from shapely.geometry import Point, shape
        feature = polygon(0.7, sericite=0.7, ferric_iron=0.7)
        lat, lon = describe_areas({"features": [feature]}, W, P, 0.6, True, 5, 50)["targets"][0]["point"]
        self.assertTrue(shape(feature["geometry"]).contains(Point(lon, lat)))

    def test_mined_areas_are_separated_and_order_is_by_score(self):
        rows = [polygon(0.7, sericite=0.7, ferric_iron=0.7), polygon(0.9, mined=0.5, sericite=0.9, ferric_iron=0.9),
                polygon(0.8, sericite=0.8, ferric_iron=0.8)]
        out = describe_areas({"features": rows}, W, P, 0.6, True, 5, 50)
        self.assertEqual([t["score"] for t in out["targets"]], [80.0, 70.0])
        self.assertEqual(len(out["excluded_targets"]), 1)
        self.assertEqual(len(describe_areas({"features": rows}, W, P, 0.6, False, 5, 50)["targets"]), 3)

    def test_contributions_add_up_to_score(self):
        t = describe_areas({"features": [polygon(0.72, sericite=0.8, ferric_iron=0.6)]}, W, P, 0.6, True, 5, 50)["targets"][0]
        self.assertAlmostEqual(sum(t["contributions"].values()), t["score"], places=0)

    def test_sensitivity_range(self):
        same = weight_sensitivity({"sericite": 0.7, "ferric_iron": 0.7}, W, 0.6)
        self.assertEqual((same["score_low"], same["score_high"], same["stability_pct"]), (70.0, 70.0, 100))
        mixed = weight_sensitivity({"sericite": 1.0, "ferric_iron": 0.0}, W, 0.6)
        self.assertLess(mixed["score_low"], 60)
        self.assertGreater(mixed["score_high"], 60)

    def test_ordinary_ground_never_stands_out(self):
        high_locally = polygon(0.95, sericite=0.95, ferric_iron=0.95, raw_sericite=-1e9, raw_ferric_iron=-1e9)
        t = describe_areas({"features": [high_locally]}, W, P, 0.6, True, 5, 50)["targets"][0]
        self.assertEqual((t["tier"], t["stands_out"], t["ordinary_index"]), (3, False, 0))

    def test_unusual_ground_is_listed_before_a_higher_local_score(self):
        ordinary = polygon(0.95, sericite=0.95, ferric_iron=0.95, raw_sericite=0, raw_ferric_iron=0)
        unusual = polygon(0.70, sericite=0.70, ferric_iron=0.70, raw_sericite=99, raw_ferric_iron=99)
        got = describe_areas({"features": [ordinary, unusual]}, W, P, 0.6, True, 5, 50)["targets"]
        self.assertEqual([(t["target_id"], t["score"], t["stands_out"]) for t in got], [("A01", 70.0, True), ("A02", 95.0, False)])

    def test_missing_reading_is_not_ranked(self):
        self.assertEqual(against_ordinary({"sericite": None}, W), {})
        self.assertEqual(tier_for({}, W, 100, 50, 50)[0], 3)

    def test_tiers(self):
        both, one = {"sericite": 95, "ferric_iron": 90}, {"sericite": 99, "ferric_iron": 40}
        self.assertEqual(tier_for(both, W, 95, 50, 85), (1, ["alteration", "iron"]))
        self.assertEqual(tier_for(both, W, 50, 50, 85)[0], 2)
        self.assertEqual(tier_for(both, W, 95, 50, 85, experimental=True)[0], 2)
        self.assertEqual(tier_for(one, W, 95, 50, 90), (2, ["alteration"]))
        self.assertEqual(tier_for(one, W, 95, 50, 95)[0], 3)
        self.assertEqual(tier_for(both, W, 95, 5, 85)[0], 3)

    def test_combined_rank(self):
        self.assertAlmostEqual(combined_rank({"sericite": 90, "ferric_iron": 90}, W), 90)
        self.assertGreater(combined_rank({"sericite": 99, "ferric_iron": 50}, W), 0.6 * 99 + 0.4 * 50)
        self.assertLess(combined_rank({"sericite": 100, "ferric_iron": 100}, W), 100)
        self.assertIsNone(combined_rank({}, W))

    def test_every_model_has_a_limit_and_reference(self):
        self.assertEqual(set(ORDINARY["limits"]), set(COMMODITY_PROFILES))
        for profile in COMMODITY_PROFILES.values():
            for key in profile["weights"]:
                if EVIDENCE[key]["group"] != "structure":
                    self.assertEqual(ORDINARY["percentiles"][key], sorted(ORDINARY["percentiles"][key]))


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
