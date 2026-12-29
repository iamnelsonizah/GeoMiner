import type { AnalysisResult, FieldNotes, FollowUpArea } from './types';
import { EVIDENCE, GROUPS } from './models';
import { formatPoint, polygonsOf, toUtm } from './geo';

const STATUS = { unchecked: 'Not checked', supported: 'Supported by field check', rejected: 'Rejected by field check' };
const SHORT = { unchecked: 'Not checked', supported: 'Supported', rejected: 'Rejected' };
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const stem = (r: AnalysisResult) => `geominer_${r.run.model}_${r.run.generated_at_utc.slice(0, 10)}`;
const noteOf = (n: FieldNotes, id: string) => n[id] ?? { status: 'unchecked' as const, note: '' };

function save(name: string, body: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvCell(v: unknown): string {
  let s = String(v ?? '');
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stops spreadsheets running notes as formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildCsv(r: AnalysisResult, notes: FieldNotes): string {
  const layers = Object.keys(r.run.weights);
  const head = ['id', 'rank', 'tier', 'stands_out', 'beats_ordinary_ground_pct', 'score', 'score_low', 'score_high', 'stability_pct', 'area_ha', 'latitude', 'longitude',
    'easting_m', 'northing_m', 'crs', 'elevation_m', ...layers.map((k) => `evidence_${k}`), 'field_status', 'field_note'];
  const rows = r.targets.map((t) => {
    const [e, n] = toUtm(t.point[1], t.point[0], r.run.grid.crs);
    const f = noteOf(notes, t.target_id);
    return [t.target_id, t.rank, t.tier, t.stands_out ? 'yes' : 'no', t.ordinary_index, t.score, t.score_low, t.score_high, t.stability_pct, t.area_ha, t.point[0], t.point[1],
      e.toFixed(1), n.toFixed(1), r.run.grid.crs, t.elevation_m, ...layers.map((k) => t.evidence[k]), STATUS[f.status], f.note];
  });
  return [head, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
}

export function buildDxf(r: AnalysisResult): string {
  const { crs } = r.run.grid;
  const out: (string | number)[] = [999, `GeoMiner areas. Coordinates in metres, ${crs}`, 0, 'SECTION', 2, 'ENTITIES'];
  for (const f of r.geojson.features) {
    const { target_id: id, elevation_m, point } = f.properties;
    const z = elevation_m ?? 0;
    for (const polygon of polygonsOf(f.geometry)) for (const ring of polygon) {
      out.push(0, 'POLYLINE', 8, id, 66, 1, 70, 9, 10, 0, 20, 0, 30, 0);
      for (const [lon, lat] of ring.slice(0, -1)) {
        const [x, y] = toUtm(lon, lat, crs);
        out.push(0, 'VERTEX', 8, id, 10, x.toFixed(2), 20, y.toFixed(2), 30, z, 70, 32);
      }
      out.push(0, 'SEQEND');
    }
    const [x, y] = toUtm(point[1], point[0], crs);
    out.push(0, 'TEXT', 8, 'LABELS', 10, x.toFixed(2), 20, y.toFixed(2), 30, z, 40, 60, 1, id);
  }
  out.push(0, 'ENDSEC', 0, 'EOF');
  return out.join('\n') + '\n';
}

export function buildKml(r: AnalysisResult): string {
  const coords = (ring: number[][]) => ring.map(([x, y]) => `${x},${y},0`).join(' ');
  const marks = r.geojson.features.map((f) => {
    const p = f.properties;
    const polys = polygonsOf(f.geometry).map(([outer, ...holes]) =>
      `<Polygon><outerBoundaryIs><LinearRing><coordinates>${coords(outer)}</coordinates></LinearRing></outerBoundaryIs>${holes.map((h) =>
        `<innerBoundaryIs><LinearRing><coordinates>${coords(h)}</coordinates></LinearRing></innerBoundaryIs>`).join('')}</Polygon>`).join('');
    return `<Placemark><name>${esc(p.target_id)}</name><description>${p.stands_out ? `Stands out, tier ${p.tier}` : p.too_small ? 'Too small to stand out' : 'No better than ordinary ground'}. Score ${p.score} of 100, ${p.area_ha} ha. Relative ranking, not a probability.</description><styleUrl>#a</styleUrl><MultiGeometry>${polys}</MultiGeometry></Placemark>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(r.run.model_name)}</name><Style id="a"><LineStyle><color>ff00e5ff</color><width>2</width></LineStyle><PolyStyle><color>4000e5ff</color></PolyStyle></Style>${marks}</Document></kml>`;
}

export function saveCsv(r: AnalysisResult, n: FieldNotes) { save(`${stem(r)}.csv`, '\ufeff' + buildCsv(r, n), 'text/csv;charset=utf-8'); }
export function saveDxf(r: AnalysisResult) { save(`${stem(r)}.dxf`, buildDxf(r), 'application/dxf'); }
export function saveKml(r: AnalysisResult) { save(`${stem(r)}.kml`, buildKml(r), 'application/vnd.google-earth.kml+xml'); }
export function saveSettings(r: AnalysisResult) { save(`${stem(r)}_run.json`, JSON.stringify({ run: r.run, coverage: r.coverage, ordinary_check: r.ordinary_check, warnings: r.warnings }, null, 2), 'application/json'); }
export function saveGeoJson(r: AnalysisResult, n: FieldNotes) {
  const features = r.geojson.features.map((f) => {
    const field = noteOf(n, f.id);
    return { ...f, properties: { ...f.properties, field_status: STATUS[field.status], field_note: field.note } };
  });
  save(`${stem(r)}.geojson`, JSON.stringify({ type: 'FeatureCollection', run: r.run, features }, null, 1), 'application/geo+json');
}

export const DATA_CREDITS = [
  'Contains modified Copernicus Sentinel-2 data, processed in Google Earth Engine.',
  'Cloud Score+ S2_HARMONIZED, Google Earth Engine.',
  'ASTER L1T radiance, NASA/METI/AIST/Japan Space Systems and U.S./Japan ASTER Science Team.',
  'Copernicus DEM GLO-30, © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA.',
  'ESA WorldCover 10 m 2021 v200, © ESA WorldCover project, contains modified Copernicus Sentinel data.',
  'Global mining polygons, Maus et al. (2022), Scientific Data 9, 433.',
];

/** A self-contained page the browser can print or save as PDF. */
export function reportHtml(r: AnalysisResult, notes: FieldNotes): string {
  const { run, coverage: c, ordinary_check: o } = r;
  const layers = Object.keys(run.weights);
  const row = (cells: unknown[], tag = 'td') => `<tr>${cells.map((x) => `<${tag}>${esc(x)}</${tag}>`).join('')}</tr>`;
  const reason = (t: FollowUpArea) => t.agreeing_groups.map((g) => GROUPS[g]).join(', ') || 'None';
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${esc(stem(r))}</title><style>
body{font:10.5pt/1.5 "IBM Plex Sans",Arial,sans-serif;color:#16211e;max-width:180mm;margin:12mm auto;padding:0 6mm}
h1{font-size:20pt;line-height:1.15;margin:0 0 2mm}h2{font-size:12.5pt;margin:8mm 0 2mm}p{margin:0 0 3mm}
table{border-collapse:collapse;width:100%;font-size:8.8pt;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:1.3mm 2mm;border-bottom:1px solid #cdd6d2;vertical-align:top}th{font-weight:600}
tr{break-inside:avoid}.areas td:nth-child(4),.areas td:nth-child(6){white-space:nowrap}.note{border:1px solid #9aa8a3;padding:3mm 4mm}button{font:inherit;padding:2mm 5mm;margin-bottom:6mm}@media print{button{display:none}body{margin:0;padding:0}}@page{margin:16mm}</style>
<button onclick="print()">Print or save as PDF</button>
<h1>${esc(run.model_name)} screening report</h1>
<p>${esc(c.area_ha.toLocaleString('en'))} ha, imagery ${esc(run.start_date)} to ${esc(run.end_date)}. Generated ${esc(run.generated_at_utc.slice(0, 16).replace('T', ' '))} UTC by GeoMiner ${esc(run.engine_version)}.</p>
<p class="note">This ranks surface indicators against each other within one area. The score is not a probability of mineralisation, a resource estimate or a drill recommendation. Every area needs geological review and field checking.</p>
<h2>Result</h2><p><b>${o.stands_out ? `${o.stands_out} of ${r.targets.length} ranked areas stand out from ordinary ground.` : o.checkable ? 'Nothing here stands out from ordinary ground.' : 'This area is too small to compare with ordinary ground.'}</b> ${o.stands_out || !o.checkable ? '' : 'This does not prove the ground is barren: ore can be buried or give no surface signal. '}An area stands out when it covers at least ${o.min_footprint_ha} ha and its spectral readings beat ${o.limit}% of ordinary ground, sampled from ${o.reference_places} randomly chosen dry, hilly places. In a separate test, ${o.false_alarms} of ${o.test_places} such places also had something that stood out.</p>
<h2>What was analysed</h2><table>
${row(['Ground scored', `${c.scored_pct}% of the area`])}${row(['Masked as vegetation', run.mask_vegetation ? `${c.vegetated_pct}% (NDVI ≥ ${run.ndvi_limit})` : `Not masked (${c.vegetated_pct}% is vegetated)`])}
${row(['Masked as water, built or cropland', `${c.water_pct}% and ${c.built_or_crop_pct}%`])}${row(['No clear satellite view', `${c.no_clear_view_pct}%`])}
${row(['Scenes', `${run.scene_counts.sentinel2} Sentinel-2, ${run.scene_counts.aster} ASTER${run.aster_used ? '' : ' (not used)'}`])}</table>
${r.warnings.map((w) => `<p>${esc(w)}</p>`).join('')}
<h2>Ranked areas</h2><table class="areas">${row(['Area', 'Result', 'Score', 'Range*', 'Hectares', 'Location (WGS 84)', 'Beats ordinary ground', 'Unusual evidence', 'Field check'], 'th')}
${r.targets.map((t) => { const f = noteOf(notes, t.target_id); return row([t.target_id, t.stands_out ? `Tier ${t.tier}` : t.too_small ? 'Too small' : 'Ordinary', t.score, `${t.score_low}–${t.score_high}`, t.area_ha, formatPoint(t.point), t.ordinary_index === null ? 'Not compared' : `${t.ordinary_index.toFixed(0)}%`, reason(t), SHORT[f.status] + (f.note ? `: ${f.note}` : '')]); }).join('')}</table>
<p>* 5th to 95th percentile when each weight is varied by up to 30%. It reflects weight choice only, not measurement error.</p>
${r.excluded_targets.length ? `<p>${r.excluded_targets.length} further area${r.excluded_targets.length > 1 ? 's were' : ' was'} set aside because at least 20% overlaps a mapped mine.</p>` : ''}
<h2>Method</h2><p>Each layer is stretched from 0 to 1 between its 2nd and 98th percentiles over the area plus ${run.reference_buffer_m / 1000} km. Layers are combined as a weighted sum, and the top ${run.top_percent}% of scored ground (score ≥ ${run.score_cutoff}) is outlined. Areas under ${run.min_area_ha} ha are dropped. Grid: ${esc(run.grid.crs)}, ${run.grid.scale_m} m.</p>
<table>${row(['Layer', 'Weight', 'Source', 'Formula', 'Stretch limits'], 'th')}${layers.map((k) => row([EVIDENCE[k].name, `${(run.weights[k] * 100).toFixed(0)}%`, EVIDENCE[k].source, EVIDENCE[k].formula, run.percentile_limits[k].map((v) => v.toFixed(3)).join(' – ')])).join('')}</table>
<h2>Data credits</h2>${DATA_CREDITS.map((d) => `<p>${esc(d)}</p>`).join('')}</html>`;
}

export function openReport(r: AnalysisResult, n: FieldNotes) {
  const url = URL.createObjectURL(new Blob([reportHtml(r, n)], { type: 'text/html' }));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
