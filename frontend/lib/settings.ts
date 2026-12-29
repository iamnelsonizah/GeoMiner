import type { AreaGeometry, RunInfo, Settings } from './types';
import { DEFAULT_MODEL, EVIDENCE, MODELS } from './models';

export const MAX_HA = 50000;
export const MIN_HA = 100;

/** The most recent complete calendar year. */
export function defaultSettings(): Settings {
  const year = new Date().getFullYear() - 1;
  return {
    model: DEFAULT_MODEL, startDate: `${year}-01-01`, endDate: `${year + 1}-01-01`,
    topPercent: 5, minAreaHa: 2, maskVegetation: true, excludeMines: true, weights: null,
  };
}

/** The settings that reproduce a finished run made with the model's own weights. */
export const settingsOf = (r: RunInfo): Settings => ({
  model: r.model, startDate: r.start_date, endDate: r.end_date, topPercent: r.top_percent, minAreaHa: r.min_area_ha,
  maskVegetation: r.mask_vegetation, excludeMines: r.exclude_mines, weights: null,
});

export const toPayload = (area: AreaGeometry, s: Settings) => ({
  geometry: area, commodity: s.model, start_date: s.startDate, end_date: s.endDate,
  top_percent: s.topPercent, min_area_ha: s.minAreaHa, mask_vegetation: s.maskVegetation,
  exclude_mine_infrastructure: s.excludeMines, custom_weights: s.weights,
});

/** Settings travel in the URL fragment, which browsers do not send to servers. */
export function encodeShare(area: AreaGeometry, s: Settings): string {
  const g = JSON.parse(JSON.stringify(area, (_, v) => (typeof v === 'number' ? Math.round(v * 1e5) / 1e5 : v)));
  return 'run=' + encodeURIComponent(JSON.stringify({ g, s }));
}

export function decodeShare(hash: string): { area: AreaGeometry; settings: Settings } | null {
  const raw = hash.replace(/^#/, '');
  if (!raw.startsWith('run=')) return null;
  try {
    const { g, s } = JSON.parse(decodeURIComponent(raw.slice(4)));
    if (!['Polygon', 'MultiPolygon'].includes(g?.type) || !Array.isArray(g.coordinates) || !(s?.model in MODELS)) return null;
    const d = defaultSettings();
    const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const num = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === 'number' && v >= lo && v <= hi ? v : fallback);
    const weights = s.weights && typeof s.weights === 'object'
      ? Object.fromEntries(Object.entries(s.weights).filter(([k, v]) => k in EVIDENCE && typeof v === 'number' && v >= 0)) as Record<string, number>
      : null;
    return {
      area: g,
      settings: {
        model: s.model,
        startDate: isDate(s.startDate) ? s.startDate : d.startDate,
        endDate: isDate(s.endDate) ? s.endDate : d.endDate,
        topPercent: num(s.topPercent, 1, 20, 5), minAreaHa: num(s.minAreaHa, 0.5, 100, 2),
        maskVegetation: s.maskVegetation !== false, excludeMines: s.excludeMines !== false,
        weights: weights && Object.keys(weights).length ? weights : null,
      },
    };
  } catch { return null; }
}
