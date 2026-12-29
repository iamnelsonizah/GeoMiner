import type { AreaGeometry, Ring } from './types';

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

function ringArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += rad(x2 - x1) * (2 + Math.sin(rad(y1)) + Math.sin(rad(y2)));
  }
  return Math.abs((sum * R * R) / 2);
}

export const polygonsOf = (g: AreaGeometry): Ring[][] => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);

/** Spherical area in hectares, with holes removed. */
export function areaHa(g: AreaGeometry | null): number {
  if (!g) return 0;
  return polygonsOf(g).reduce((t, [outer, ...holes]) => t + ringArea(outer) - holes.reduce((h, r) => h + ringArea(r), 0), 0) / 1e4;
}

export function boundsOf(g: AreaGeometry): [number, number, number, number] {
  let w = 180, s = 90, e = -180, n = -90;
  for (const [outer] of polygonsOf(g)) for (const [x, y] of outer) {
    w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
  }
  return [w, s, e, n];
}

export const fromBbox = ([w, s, e, n]: [number, number, number, number]): AreaGeometry => ({
  type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]],
});

const cleanRing = (ring: unknown): Ring => {
  if (!Array.isArray(ring)) throw new Error('bad ring');
  const out = ring.map((p) => [Number(p[0]), Number(p[1])]);
  if (out.length < 3 || out.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) throw new Error('bad ring');
  if (out.some(([x, y]) => Math.abs(x) > 180 || Math.abs(y) > 90)) {
    throw new Error('Coordinates are not in degrees. Export the boundary as WGS 84 (EPSG:4326) and try again.');
  }
  const [a, b] = [out[0], out[out.length - 1]];
  return a[0] === b[0] && a[1] === b[1] ? out : [...out, [...a]];
};

function combine(polygons: Ring[][]): AreaGeometry {
  if (!polygons.length) throw new Error('No polygon was found in this file.');
  return polygons.length === 1 ? { type: 'Polygon', coordinates: polygons[0] } : { type: 'MultiPolygon', coordinates: polygons };
}

type Json = { type?: string; features?: Json[]; geometry?: Json; geometries?: Json[]; coordinates?: unknown };

function collect(node: Json | undefined, out: Ring[][]) {
  if (!node) return;
  if (node.type === 'FeatureCollection') node.features?.forEach((f) => collect(f, out));
  else if (node.type === 'Feature') collect(node.geometry, out);
  else if (node.type === 'GeometryCollection') node.geometries?.forEach((g) => collect(g, out));
  else if (node.type === 'Polygon') out.push((node.coordinates as unknown[]).map(cleanRing));
  else if (node.type === 'MultiPolygon') (node.coordinates as unknown[][]).forEach((p) => out.push(p.map(cleanRing)));
}

/** Reads every polygon in a GeoJSON or KML file. */
export function parseBoundary(name: string, text: string): AreaGeometry {
  const polygons: Ring[][] = [];
  if (/\.kml$/i.test(name) || text.trimStart().startsWith('<')) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('This KML file could not be read.');
    const ring = (el: Element) => cleanRing((el.getElementsByTagName('coordinates')[0]?.textContent ?? '').trim().split(/\s+/).map((t) => t.split(',')));
    for (const poly of Array.from(doc.getElementsByTagName('Polygon'))) {
      const outer = poly.getElementsByTagName('outerBoundaryIs')[0];
      if (outer) polygons.push([ring(outer), ...Array.from(poly.getElementsByTagName('innerBoundaryIs')).map(ring)]);
    }
  } else {
    let parsed: Json;
    try { parsed = JSON.parse(text); } catch { throw new Error('This file is not valid GeoJSON or KML.'); }
    collect(parsed, polygons);
  }
  return combine(polygons);
}

/** WGS 84 to UTM metres. Good to well under a metre inside the zone. */
export function toUtm(lon: number, lat: number, epsg: string): [number, number] {
  const code = Number(epsg.replace('EPSG:', ''));
  const south = code >= 32700;
  const zone = code - (south ? 32700 : 32600);
  const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const phi = rad(lat), lam = rad(lon - (zone * 6 - 183));
  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const T = Math.tan(phi) ** 2, C = ep2 * Math.cos(phi) ** 2, A = Math.cos(phi) * lam;
  const M = a * ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * phi
    - ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * phi)
    + ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * phi)
    - ((35 * e2 ** 3) / 3072) * Math.sin(6 * phi));
  const x = k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120) + 500000;
  const y = k0 * (M + N * Math.tan(phi) * ((A * A) / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24
    + ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720));
  return [x, y + (south ? 1e7 : 0)];
}

export const formatPoint = ([lat, lon]: [number, number]) =>
  `${Math.abs(lat).toFixed(5)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(5)}° ${lon < 0 ? 'W' : 'E'}`;

export const formatHa = (ha: number) =>
  ha >= 1000 ? `${(ha / 100).toLocaleString('en', { maximumFractionDigits: 1 })} km²` : `${ha.toLocaleString('en', { maximumFractionDigits: 1 })} ha`;
