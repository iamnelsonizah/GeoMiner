"""Set the "stands out" limits from randomly chosen ordinary ground.

1. python background.py samples.json        choose and sample random dry places
2. python grids.py samples.json grids       download the engine's layers for each
3. python calibrate.py samples.json grids   write ordinary_ground.json, print the test

Even-numbered random places set the tables and limits. Odd-numbered places
are kept back and only measure false alarms. Known deposits set nothing here.
"""
from __future__ import annotations

import json
import random
import sys
from pathlib import Path

import numpy as np
from scipy import ndimage

import prospectivity_model as pm
from analysis import MIN_ASTER_COVERAGE
from benchmark import SITES
from grids import CELL_M, MISSING

REFERENCE = Path(__file__).parent / "ordinary_ground.json"
MIN_ROWS = 150
MIN_AREA_HA = 2.0
FALSE_ALARM_TARGET = 0.20  # share of ordinary places where something may still stand out


def is_random(name: str) -> bool:
    return name.startswith("random_")


def is_calibration(name: str) -> bool:
    return is_random(name) and int(name[-2:]) % 2 == 0


def percentile_tables(samples: dict) -> tuple[int, dict]:
    rng = random.Random(0)
    used = [n for n, s in samples.items() if is_calibration(n) and len(s["rows"]) >= MIN_ROWS]
    pooled = np.array([row for n in used for row in rng.sample(samples[n]["rows"], MIN_ROWS)])
    columns = samples[used[0]]["columns"]
    marks = np.arange(1, 101)
    return len(used), {k: np.percentile(pooled[:, columns.index(k)], marks).round(4).tolist() for k in pm.SPECTRAL_KEYS}


def areas_in(grid: np.ndarray, model: str) -> list[dict]:
    """The engine's scoring, repeated on a downloaded grid."""
    inside, mined = grid["inside"] > 0.5, grid["mined"] > 0.5
    ground = grid["hydroxyl_clay"] != MISSING
    aster = (grid["sericite"] != MISSING)[inside & ground].mean() >= MIN_ASTER_COVERAGE
    weights = pm.resolve_weights(pm.COMMODITY_PROFILES[model]["weights"], bool(aster))
    layers = {k: grid[k] for k in weights}
    valid = np.all([v != MISSING for v in layers.values()], axis=0)
    evidence = {}
    for k, v in layers.items():
        low, high = np.percentile(v[(v != MISSING) & ~mined & ground], [2, 98])
        evidence[k] = np.clip((v - low) / max(high - low, 1e-3), 0, 1)
    score = sum(evidence[k] * w for k, w in weights.items())
    cutoff = np.percentile(score[inside & valid & ~mined], 95)
    labels, count = ndimage.label(inside & valid & (score >= cutoff))
    if not count:
        return []
    index = np.arange(1, count + 1)
    means = {k: ndimage.mean(v, labels, index) for k, v in
             {"score": score, "mined": mined.astype(float), **{f"e_{k}": evidence[k] for k in weights}, **{f"r_{k}": layers[k] for k in weights}}.items()}
    sizes = np.bincount(labels.ravel())[1:] * CELL_M ** 2 / 1e4
    order = [i for i in np.argsort(-means["score"]) if sizes[i] >= MIN_AREA_HA and means["mined"][i] < 0.2][:15]
    out = []
    for i in order:
        e = {k: float(means[f"e_{k}"][i]) for k in weights}
        ranks = pm.against_ordinary({k: float(means[f"r_{k}"][i]) for k in weights}, weights)
        out.append({"score": float(means["score"][i]), "area_ha": float(sizes[i]), "evidence": e, "weights": weights, "ranks": ranks,
                    "index": pm.combined_rank(ranks, weights),
                    "stability": pm.weight_sensitivity(e, weights, float(cutoff))["stability_pct"]})
    return out


def main(samples_path: str, folder: str) -> None:
    places, tables = percentile_tables(json.loads(Path(samples_path).read_text()))
    pm.ORDINARY.update(places=places, percentiles=tables)
    grids = {p.stem: np.load(p) for p in sorted(Path(folder).glob("*.npy"))}
    limits, deposits = {}, []
    places = min(places, sum(is_calibration(n) for n in grids))
    for model, profile in pm.COMMODITY_PROFILES.items():
        found = {n: areas_in(g, model) for n, g in grids.items() if is_random(n) or SITES[n]["model"] == model}
        best = {n: max((a["index"] for a in areas if a["area_ha"] >= pm.MIN_FOOTPRINT_HA), default=0.0) for n, areas in found.items()}
        limit = round(float(np.percentile([v for n, v in best.items() if is_calibration(n)], 100 * (1 - FALSE_ALARM_TARGET))), 1)
        test = [n for n in best if is_random(n) and not is_calibration(n)]
        limits[model] = {"index": limit, "test_places": len(test), "false_alarms": int(sum(best[n] >= limit for n in test))}
        print(f"\n{profile['name']}: {limits[model]}")
        for n in sorted((n for n in best if n in SITES), key=lambda n: -best[n]):
            print(f"  {SITES[n]['set']:12}{n:14}{best[n]:5.1f}  {'stands out' if best[n] >= limit else 'ordinary':11}",
                  f"{sum(a['index'] >= limit and a['area_ha'] >= pm.MIN_FOOTPRINT_HA for a in found[n])} of {len(found[n])} areas")
            deposits.append({"site": n, "set": SITES[n]["set"], "model": model, "best_index": round(best[n], 1), "stands_out": bool(best[n] >= limit)})
    REFERENCE.write_text(json.dumps({"places": places, "limits": limits, "deposits": deposits, "percentiles": tables}) + "\n")


if __name__ == "__main__":
    main(*sys.argv[1:3])
