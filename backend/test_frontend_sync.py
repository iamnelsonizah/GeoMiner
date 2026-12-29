"""The website must show the same models and benchmark the engine uses."""
import json
import unittest
from pathlib import Path

from export_catalogue import TARGET, catalogue
from export_examples import SOURCE, TARGET as EXAMPLES
from main import app
from prospectivity_model import COMMODITY_PROFILES, ORDINARY, resolve_weights


@unittest.skipUnless(TARGET.exists(), "frontend is not present in this deployment")
class SyncTests(unittest.TestCase):
    def test_catalogue(self):
        self.assertEqual((TARGET / "catalogue.json").read_text(encoding="utf-8"), catalogue(), "Run: python export_catalogue.py")

    def test_benchmark(self):
        engine = (Path(__file__).parent / "benchmark_results.json").read_text(encoding="utf-8")
        self.assertEqual((TARGET / "benchmark.json").read_text(encoding="utf-8"), engine, "Run: python export_catalogue.py")


    def test_saved_examples(self):
        """Saved runs must come from this engine, or the site shows results it would no longer give."""
        for example in json.loads(SOURCE.read_text(encoding="utf-8")):
            with self.subTest(example["id"]):
                folder = EXAMPLES / example["id"]
                result = json.loads((folder / "result.json").read_text(encoding="utf-8"))
                run, fix = result["run"], f"Run: python export_examples.py {example['id']}"
                w, s, e, n = example["bbox"]
                self.assertEqual(run["geometry"]["coordinates"], [[[w, s], [e, s], [e, n], [w, n], [w, s]]], fix)
                self.assertEqual((run["model"], run["engine_version"]), (example["model"], app.version), fix)
                weights = resolve_weights(COMMODITY_PROFILES[example["model"]]["weights"], run["aster_used"])
                self.assertEqual(run["weights"], {k: round(v, 4) for k, v in weights.items()}, fix)
                self.assertEqual(result["ordinary_check"]["limit"], ORDINARY["limits"][example["model"]]["index"], fix)
                self.assertLessEqual({"score", "true_color", "hillshade", *run["weights"]}, set(result["layers"]), fix)
                for url in result["layers"].values():
                    self.assertGreater((EXAMPLES.parent / url.lstrip("/")).stat().st_size, 0, fix)


if __name__ == "__main__":
    unittest.main()
