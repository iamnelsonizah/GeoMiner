import type { AreaGeometry } from './types';
import { boundsOf } from './geo';

// Published maps shown beside a result. Nothing here feeds the score.

export const GEOLOGY_TILES = 'https://tiles.macrostrat.org/carto/{z}/{x}/{y}.png';
export const GEOLOGY_CREDIT = 'Geology: Macrostrat, CC BY 4.0';
const ROCKS_URL = 'https://macrostrat.org/api/v2/geologic_units/map';
const DEPOSITS_URL = 'https://services.arcgis.com/v01gqwM5QqNysAAi/arcgis/rest/services/Mineral_Resources_Data_System_MRDS_Compact_Version/FeatureServer/0/query';
/** About 5 km, so deposits just outside the outline still show. */
const MARGIN_DEG = 0.05;

export const CONTEXT_CREDITS = [
  'Rock types: Macrostrat (Peters et al. 2018), CC BY 4.0, compiled from published geological maps. Each reading names its source map.',
  'Known deposits: Mineral Resources Data System (MRDS), U.S. Geological Survey.',
];

export interface Rock { name: string; kind: string; age: string; source: string; detail: string }

/** How closely the source map was drawn, in words a reader can act on. */
const SCALES: Record<string, string> = {
  tiny: 'World overview map, very generalised', small: 'Continental map, generalised', medium: 'Regional map', large: 'Detailed map',
};

const RANKS: Record<string, string> = { major: 'mainly', minor: 'some', incidental: 'traces of' };
// Some sources write lithology as "Major:{andesite,dacite}, Minor:{tuff}".
const plain = (s: string | null | undefined) => (s ?? '').replace(/(\w+):\{([^}]*)\}/g, (_, rank: string, list: string) => `${RANKS[rank.toLowerCase()] ?? rank.toLowerCase()} ${list.replace(/,\s*/g, ', ')}`).replace(/\s+/g, ' ').trim();
const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const rocks = new Map<string, Promise<Rock | null>>();

/** The rock on the most detailed published map at a point, or null where none is mapped. */
export function rockAt(lat: number, lon: number): Promise<Rock | null> {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const known = rocks.get(key);
  if (known) return known;
  const [y, x] = key.split(',');
  const request = (async () => {
    const r = await fetch(`${ROCKS_URL}?lat=${y}&lng=${x}`, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('geology');
    const { data, refs } = (await r.json()).success as { data: Record<string, string>[]; refs: Record<string, string> };
    const unit = data.find((u) => u.name || u.lith); // listed from most to least detailed
    if (!unit) return null;
    const kind = plain(unit.lith);
    const name = plain(unit.name) || upperFirst(kind);
    return {
      name, kind: kind.toLowerCase() === name.toLowerCase() ? '' : upperFirst(kind),
      age: unit.best_int_name || unit.t_int_name || '', source: refs?.[unit.source_id]?.trim() ?? '', detail: SCALES[unit.scale] ?? '',
    };
  })();
  rocks.set(key, request);
  request.catch(() => rocks.delete(key));
  return request;
}

export interface Deposit { id: string; name: string; status: string; mined: boolean; commodities: string; point: [number, number]; url: string | null }

const COMMODITIES: Record<string, string> = {
  AU: 'gold', AG: 'silver', CU: 'copper', MO: 'molybdenum', PB: 'lead', ZN: 'zinc', FE: 'iron', LI: 'lithium', SN: 'tin', W: 'tungsten', NI: 'nickel', CO: 'cobalt',
  CR: 'chromium', MN: 'manganese', U: 'uranium', V: 'vanadium', TI: 'titanium', HG: 'mercury', SB: 'antimony', AS: 'arsenic', BI: 'bismuth', TE: 'tellurium', NB: 'niobium',
  TA: 'tantalum', BE: 'beryllium', REE: 'rare earths', AL: 'aluminium', K: 'potassium', S: 'sulfur', BA: 'barite', BRT: 'barite', F: 'fluorite', P: 'phosphate', MG: 'magnesium',
  RB: 'rubidium', CS: 'caesium', SIL: 'silica', GYP: 'gypsum', PUM: 'pumice', GEM: 'gemstones', MIC: 'mica', FLD: 'feldspar', TLC: 'talc', ASB: 'asbestos', GRF: 'graphite',
  ZEO: 'zeolites', PER: 'perlite', DIT: 'diatomite', LST: 'limestone', CLY: 'clay', STN: 'stone', SDG: 'sand and gravel', GRT: 'garnet', GEO: 'geothermal', PGE: 'platinum metals', PT: 'platinum',
};
const commodityNames = (codes: string) => upperFirst([...new Set(codes.trim().split(/\s+/).map((c) => COMMODITIES[c] ?? COMMODITIES[c.split('_')[0]] ?? c.toLowerCase()))].filter(Boolean).join(', '));

export interface Deposits { list: Deposit[]; more: boolean }

/** Recorded deposits in and around an area. Processing plants and building stone are left out. */
export async function knownDeposits(area: AreaGeometry): Promise<Deposits> {
  const [w, s, e, n] = boundsOf(area);
  const query = new URLSearchParams({
    where: "DEV_STAT <> 'Plant' AND SITE_NAME NOT LIKE '(Facility)%' AND CODE_LIST NOT IN (' SDG',' STN_C',' STN')",
    geometry: [w - MARGIN_DEG, s - MARGIN_DEG, e + MARGIN_DEG, n + MARGIN_DEG].map((v) => v.toFixed(3)).join(','),
    geometryType: 'esriGeometryEnvelope', inSR: '4326', outSR: '4326', outFields: 'DEP_ID,SITE_NAME,DEV_STAT,CODE_LIST,URL', f: 'geojson',
  });
  const r = await fetch(`${DEPOSITS_URL}?${query}`, { signal: AbortSignal.timeout(20000) });
  const data = r.ok ? await r.json() : null;
  if (!Array.isArray(data?.features)) throw new Error('deposits'); // the service reports errors with status 200
  return {
    more: !!(data.properties?.exceededTransferLimit ?? data.exceededTransferLimit),
    list: (data.features as GeoJSON.Feature<GeoJSON.Point, Record<string, string | null>>[]).filter((f) => f.geometry).map(({ geometry, properties: p }) => ({
      id: p.DEP_ID ?? '', name: p.SITE_NAME?.replace(/\s+/g, ' ').trim() || 'Unnamed', status: p.DEV_STAT && p.DEV_STAT !== 'Unknown' ? p.DEV_STAT : 'Status not recorded',
      mined: /producer/i.test(p.DEV_STAT ?? ''), commodities: commodityNames(p.CODE_LIST ?? ''),
      point: [geometry.coordinates[1], geometry.coordinates[0]], url: p.URL?.startsWith('https://mrdata.usgs.gov/') ? p.URL : null,
    })),
  };
}
