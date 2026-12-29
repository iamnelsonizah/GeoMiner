"""Write the model catalogue the website displays. Run after changing models."""
import json
from pathlib import Path

from prospectivity_model import COMMODITY_PROFILES, EVIDENCE, GROUPS

TARGET = Path(__file__).parent.parent / "frontend" / "lib"


def catalogue() -> str:
    data = {"groups": GROUPS, "evidence": EVIDENCE, "models": COMMODITY_PROFILES}
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    (TARGET / "catalogue.json").write_text(catalogue(), encoding="utf-8")
    (TARGET / "benchmark.json").write_text((Path(__file__).parent / "benchmark_results.json").read_text(encoding="utf-8"), encoding="utf-8")
