"""The website must show the same models and benchmark the engine uses."""
import unittest
from pathlib import Path

from export_catalogue import TARGET, catalogue


@unittest.skipUnless(TARGET.exists(), "frontend is not present in this deployment")
class SyncTests(unittest.TestCase):
    def test_catalogue(self):
        self.assertEqual((TARGET / "catalogue.json").read_text(encoding="utf-8"), catalogue(), "Run: python export_catalogue.py")

    def test_benchmark(self):
        engine = (Path(__file__).parent / "benchmark_results.json").read_text(encoding="utf-8")
        self.assertEqual((TARGET / "benchmark.json").read_text(encoding="utf-8"), engine, "Run: python export_catalogue.py")


if __name__ == "__main__":
    unittest.main()
