"""Live check that the engine still ranks known deposits where it did before.

Needs Earth Engine access and takes about a minute. Run: python test_regression.py
"""
import json
import pathlib
import unittest

from benchmark import run
from gee_service import initialize_gee

RECORDED = {s["name"]: s["v2"] for s in json.loads(
    (pathlib.Path(__file__).parent / "benchmark_results.json").read_text())["sites"]}
# Small shifts come from Earth Engine reprocessing; larger ones mean the method changed.
TOLERANCE = 3.0


class KnownDeposits(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not initialize_gee():
            raise unittest.SkipTest("Earth Engine is not available")

    def check(self, site: str, name: str):
        _, result = run(site)
        self.assertNotIn("error", result, result.get("error"))
        self.assertIsNotNone(result["percentile"], "the deposit itself was not scored")
        self.assertTrue(result["aster_used"])
        self.assertAlmostEqual(result["percentile"], RECORDED[name], delta=TOLERANCE)

    def test_cuprite(self):
        self.check("cuprite", "Cuprite")

    def test_relincho(self):
        self.check("relincho", "Relincho")


if __name__ == "__main__":
    unittest.main()
