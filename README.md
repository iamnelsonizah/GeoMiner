# GeoMiner

GeoMiner ranks ground for mineral exploration follow-up using free satellite data. Outline an area, choose a deposit model, and it returns ranked areas with the evidence behind each one.

It is a screening tool. Scores compare ground within one area. They are not probabilities, resource estimates or drill recommendations.

## What it uses

| Data | Used for |
|---|---|
| Sentinel-2 with Cloud Score+ | Iron oxides, undivided hydroxyl minerals, imagery |
| ASTER, 2000 to 2008 | Alunite/kaolinite, sericite/illite, chlorite/carbonate, quartz |
| Copernicus GLO-30 elevation | Shaded relief and lineaments |
| ESA WorldCover | Masking water, buildings and cropland |
| Mining polygons (Maus et al. 2022) | Setting aside ground that is already mined |
| Macrostrat geological maps | Shown for context, not scored |
| USGS Mineral Resources Data System | Known deposits, shown for context, not scored |

Deposit models: porphyry copper, epithermal gold, lithium pegmatite, iron oxide, volcanogenic massive sulfide.

## How well it works

`backend/benchmark_results.json` records how known deposits rank against the ground around them, where 50 is chance. Seven held-out deposits is a small sample, and the lithium, iron and massive sulfide models have not been tested. The Methods page explains the test and its misses.

Each area is also compared with randomly chosen dry ground elsewhere, so GeoMiner can report that nothing stands out. About one in three random places still raises an alarm, so an area that stands out is a lead to check, not a find.

## Run it locally

Backend, from `backend/`:

```bash
python3 -m venv venv && source venv/bin/activate && pip install -r requirements.txt
```

```bash
uvicorn main:app --reload --port 8000
```

It needs Earth Engine access: put `credentials.json` in `backend/`, or set `GEE_PROJECT` and `GEE_SERVICE_ACCOUNT` in `.env`.

Frontend, from `frontend/`:

```bash
npm install && NEXT_PUBLIC_BACKEND_URL=http://localhost:8000 npm run dev
```

Then open http://localhost:3000.

## Checks

GitHub runs the backend tests, lint and the site build on every push (`.github/workflows/checks.yml`). They report problems but do not hold back a deployment. The known-deposit test needs Earth Engine, so run it by hand from `backend/` after changing the scoring:

```bash
python test_regression.py
```

## Saved examples

The five examples open from results saved in `frontend/public/examples`, so they need no Earth Engine quota. After changing the engine, the models or `frontend/lib/examples.json`, save them again from `backend/` (needs Earth Engine access and `cwebp`):

```bash
python export_examples.py
```

`test_frontend_sync.py` fails when they are out of date.

## Deploying

Version 2 changed the API, and 2.1 added the check against ordinary ground. Deploy the backend and frontend together: the new frontend will not run against an older backend.

Earth Engine's free tier is for noncommercial use. Company use needs a commercial Earth Engine registration.
