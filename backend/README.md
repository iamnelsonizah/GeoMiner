# GeoMiner backend

FastAPI service that runs the analysis on Google Earth Engine.

| File | What it does |
|---|---|
| `main.py` | API routes and input checks |
| `analysis.py` | One analysis, from images to ranked areas |
| `gee_service.py` | Earth Engine sign-in, imagery, terrain, masks |
| `spectral_indices.py` | Alteration and iron-oxide layers |
| `structural_service.py` | Lineaments from shaded relief |
| `prospectivity_model.py` | Deposit models, scoring, tiers, outlines |
| `benchmark.py` | Scores known deposits. Results are in `benchmark_results.json` |
| `background.py`, `grids.py`, `calibrate.py` | Set the "stands out" limits from random dry ground. Results are in `ordinary_ground.json` |
| `export_catalogue.py` | Writes the model and benchmark data the frontend uses |

## Tests

No Earth Engine needed:

```bash
python -m unittest test_scoring test_validation test_frontend_sync
```

Uses Earth Engine:

```bash
python test_backend.py
python test_regression.py
```

## Changing a weight or a layer

1. Edit `prospectivity_model.py` or `spectral_indices.py`.
2. Run `python benchmark.py` and update `benchmark_results.json`.
3. Recalibrate if a formula or weight changed: see the top of `calibrate.py`. It needs numpy and scipy, which the server does not.
4. Run `python export_catalogue.py` so the frontend shows the same numbers.

Do not tune weights or limits to improve the held-out sites or the kept-back random places. That would remove the only fair test.

## Settings

`GEE_MAX_CONCURRENCY` (default 2) limits simultaneous Earth Engine requests. Raise it only if the project's quota allows.
