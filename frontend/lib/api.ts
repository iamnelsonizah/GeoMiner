import type { AnalysisResult, AreaGeometry, PointReading, Settings } from './types';
import { toPayload } from './settings';

export const API_URL = (process.env.NEXT_PUBLIC_BACKEND_URL || 'https://geominer.fastapicloud.dev').replace(/\/+$/, '');

export type ServerState = 'checking' | 'ready' | 'outdated' | 'offline';

export async function checkServer(): Promise<ServerState> {
  try {
    const r = await fetch(`${API_URL}/health`, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) return 'offline';
    const h = await r.json();
    const [major, minor] = String(h.version).split('.').map(Number);
    if (!(major > 2 || (major === 2 && minor >= 1))) return 'outdated';
    return h.gee_initialized ? 'ready' : 'offline';
  } catch { return 'offline'; }
}

async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`${API_URL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new Error('The analysis server could not be reached. Check your connection and run again.');
  }
  const data = await r.json().catch(() => null);
  if (r.ok && data) return data as T;
  const detail = data?.detail;
  if (typeof detail === 'string') throw new Error(detail);
  if (Array.isArray(detail)) throw new Error(detail.map((d: { loc?: string[]; msg: string }) => `${d.loc?.slice(1).join(' ')}: ${d.msg}`).join('. '));
  throw new Error('The analysis server returned an error. Run again in a minute.');
}

/** A finished run published with the website, so it needs no analysis server. */
export async function loadExample(id: string): Promise<AnalysisResult> {
  const r = await fetch(`/examples/${id}/result.json`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('missing');
  return r.json();
}

export const runAnalysis = (area: AreaGeometry, s: Settings, signal: AbortSignal) =>
  post<AnalysisResult>('/api/prospectivity', toPayload(area, s), signal);
export const inspectPoint = (area: AreaGeometry, s: Settings, lat: number, lon: number) =>
  post<PointReading>('/api/inspect', { ...toPayload(area, s), lat, lon });
export const geotiffLink = (area: AreaGeometry, s: Settings) =>
  post<{ url: string }>('/api/export/geotiff', toPayload(area, s));
