'use client';

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import '@geoman-io/leaflet-geoman-free';
import type { AnalysisResult, AreaGeometry } from '@/lib/types';
import { boundsOf, polygonsOf } from '@/lib/geo';
import { GEOLOGY_CREDIT, GEOLOGY_TILES, rockAt, type Deposit } from '@/lib/context';

export type Tool = 'pan' | 'rectangle' | 'polygon' | 'inspect';
export type Basemap = 'satellite' | 'topo' | 'street';

const BASEMAPS: Record<Basemap, [string, string, number]> = {
  satellite: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', 'Imagery © Esri, Maxar, Earthstar Geographics', 18],
  topo: ['https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', '© OpenTopoMap, © OpenStreetMap contributors', 17],
  street: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png', '© OpenStreetMap contributors', 19],
};

export type DrawState = 'idle' | 'drawing' | 'failed';
type Bounds = [number, number, number, number];
const latLngBounds = ([w, s, e, n]: Bounds): L.LatLngBoundsExpression => [[s, w], [n, e]];

/** Earth Engine turns tiles away when it is busy. Left alone, those gaps look like ground with no evidence. */
const RETRIES = 6;
function evidenceTiles(url: string, area: AreaGeometry, options: L.TileLayerOptions, onState?: (s: DrawState) => void) {
  const waiting = new Map<HTMLImageElement, ReturnType<typeof setTimeout>>();
  const tries = new Map<HTMLImageElement, number>();
  const failed = new Set<HTMLImageElement>();
  const layer = L.tileLayer(url, { pane: 'evidence', bounds: latLngBounds(boundsOf(area)), maxNativeZoom: 15, maxZoom: 19, ...options });
  const report = () => onState?.(layer.isLoading() || waiting.size ? 'drawing' : failed.size ? 'failed' : 'idle');
  const forget = (img: HTMLImageElement) => { clearTimeout(waiting.get(img)); waiting.delete(img); tries.delete(img); failed.delete(img); };
  layer.on('tileerror', (ev) => {
    const img = ev.tile as HTMLImageElement;
    const n = tries.get(img) ?? 0;
    const src = img.src;
    clearTimeout(waiting.get(img)); waiting.delete(img);
    if (n >= RETRIES) failed.add(img);
    else {
      tries.set(img, n + 1);
      waiting.set(img, setTimeout(() => { img.src = ''; img.src = src; }, 800 * 1.7 ** n * (0.7 + Math.random() * 0.6)));
    }
    report();
  });
  layer.on('tileload', (ev) => { forget(ev.tile as HTMLImageElement); report(); });
  layer.on('tileunload', (ev) => { forget(ev.tile as HTMLImageElement); report(); });
  layer.on('loading load', report);
  layer.on('remove', () => { waiting.forEach((t) => clearTimeout(t)); waiting.clear(); failed.clear(); tries.clear(); onState?.('idle'); });
  return layer;
}

/** Saved examples come as one picture over their rectangle instead of map tiles. */
function evidenceLayer(url: string, area: AreaGeometry, options: L.TileLayerOptions, onState?: (s: DrawState) => void): L.TileLayer | L.ImageOverlay {
  if (url.includes('{z}')) return evidenceTiles(url, area, options, onState);
  const picture = L.imageOverlay(url, latLngBounds(boundsOf(area)), { pane: 'evidence', opacity: options.opacity, zIndex: options.zIndex });
  picture.on('add', () => onState?.('drawing'));
  picture.on('load remove', () => onState?.('idle'));
  picture.on('error', () => onState?.('failed'));
  return picture;
}

/** Where only a generalised map exists the source has no close-up tiles, so the nearest coarser one is enlarged. */
const COARSEST_ROCK_ZOOM = 3;
const rockTiles = new Map<string, Promise<HTMLImageElement | null>>();
function rockTile(z: number, x: number, y: number): Promise<HTMLImageElement | null> {
  const url = GEOLOGY_TILES.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`);
  const known = rockTiles.get(url);
  if (known) return known;
  const tile = new Promise<HTMLImageElement | null>((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = url;
  });
  if (rockTiles.size > 600) rockTiles.clear();
  rockTiles.set(url, tile);
  return tile;
}
async function drawRocks(canvas: HTMLCanvasElement, at: L.Coords): Promise<boolean> {
  const span = 2 ** at.z;
  const x = ((at.x % span) + span) % span;
  for (let up = 0; at.z - up >= COARSEST_ROCK_ZOOM; up++) {
    const img = await rockTile(at.z - up, x >> up, at.y >> up);
    if (!img) continue;
    const part = img.naturalWidth / 2 ** up;
    const offset = (v: number) => (v - ((v >> up) << up)) * part;
    canvas.getContext('2d')?.drawImage(img, offset(x), offset(at.y), part, part, 0, 0, canvas.width, canvas.height);
    return true;
  }
  return false;
}
const RockLayer = L.GridLayer.extend({
  createTile(at: L.Coords, done: L.DoneCallback) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    drawRocks(canvas, at).then((ok) => done(ok ? undefined : new Error('no rock map'), canvas));
    return canvas;
  },
}) as unknown as new (options: L.TileLayerOptions) => L.GridLayer;

/** Popup text comes from outside databases, so it is only ever added as text. */
function lines(title: string, rows: string[], link?: { href: string; text: string } | null): HTMLElement {
  const box = document.createElement('div');
  box.className = 'map-note';
  const head = document.createElement('strong');
  head.textContent = title;
  box.append(head, ...rows.filter(Boolean).map((r) => { const p = document.createElement('p'); p.textContent = r; return p; }));
  if (link) {
    const a = document.createElement('a');
    a.href = link.href; a.textContent = link.text; a.target = '_blank'; a.rel = 'noreferrer';
    box.append(a);
  }
  return box;
}

export interface View { key: number; bounds: Bounds }

interface Props {
  area: AreaGeometry | null; onArea: (g: AreaGeometry) => void;
  tool: Tool; onToolDone: () => void; onInspect: (lat: number, lon: number) => void; inspectPoint: [number, number] | null;
  result: AnalysisResult | null; layer: string | null; opacity: number; overlays: string[];
  selectedId: string | null; onSelect: (id: string) => void;
  deposits: Deposit[] | null; basemap: Basemap; view: View; onDrawState: (s: DrawState) => void;
}

export default function MapView(p: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const live = useRef(p);
  const applyView = useRef<(() => void) | null>(null);
  useEffect(() => { live.current = p; });

  useEffect(() => {
    if (!box.current) return;
    const m = L.map(box.current, { zoomControl: false, minZoom: 2, worldCopyJump: true });
    const [w, s, e, n] = live.current.view.bounds;
    m.fitBounds([[s, w], [n, e]]);
    L.control.zoom({ position: 'bottomright' }).addTo(m);
    L.control.scale({ position: 'bottomright', imperial: false }).addTo(m);
    m.createPane('evidence').style.zIndex = '300';
    m.createPane('deposits').style.zIndex = '450';
    m.on('pm:create', (ev) => {
      const g = (ev.layer as L.Polygon).toGeoJSON().geometry as AreaGeometry;
      m.removeLayer(ev.layer);
      live.current.onArea(g);
      live.current.onToolDone();
    });
    m.on('click', (ev) => { if (live.current.tool === 'inspect') live.current.onInspect(ev.latlng.lat, ev.latlng.lng); });
    const ro = new ResizeObserver(() => { m.invalidateSize(); applyView.current?.(); });
    ro.observe(box.current);
    map.current = m;
    return () => { ro.disconnect(); m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    // On a phone the map may be hidden when the view changes, so wait until it has a size.
    applyView.current = () => {
      const m = map.current;
      if (!m || !box.current?.clientWidth) return;
      applyView.current = null;
      m.invalidateSize({ pan: false });
      m.fitBounds(latLngBounds(p.view.bounds), { padding: [24, 24], maxZoom: 15 });
    };
    applyView.current();
  }, [p.view]);

  useEffect(() => {
    const m = map.current; if (!m) return;
    const [url, attribution, maxNativeZoom] = BASEMAPS[p.basemap];
    const t = L.tileLayer(url, { attribution, maxNativeZoom, maxZoom: 19 }).addTo(m);
    return () => { t.remove(); };
  }, [p.basemap]);

  useEffect(() => {
    const m = map.current; if (!m) return;
    m.pm.disableDraw();
    const style = { color: '#ffffff', weight: 2, fillColor: '#ffffff', fillOpacity: 0.12 };
    if (p.tool === 'rectangle' || p.tool === 'polygon') {
      m.pm.enableDraw(p.tool === 'rectangle' ? 'Rectangle' : 'Polygon', { pathOptions: style, templineStyle: style, hintlineStyle: { ...style, dashArray: '4 4' } });
    }
  }, [p.tool]);

  // Study area: white line over a dark casing reads on any imagery
  useEffect(() => {
    const m = map.current; if (!m || !p.area) return;
    const rings = polygonsOf(p.area).map((poly) => poly.map((r) => r.map(([x, y]) => [y, x] as [number, number])));
    const g = L.layerGroup([
      L.polygon(rings, { color: '#13201c', weight: 5, opacity: 0.55, fill: false, interactive: false, pmIgnore: true }),
      L.polygon(rings, { color: '#ffffff', weight: 2, fill: false, interactive: false, pmIgnore: true }),
    ]).addTo(m);
    return () => { g.remove(); };
  }, [p.area]);

  const raster = p.layer && p.result ? p.result.layers[p.layer] : null;
  const tile = useRef<L.GridLayer | L.ImageOverlay | null>(null);
  const layerBounds = p.result?.run.geometry;
  useEffect(() => {
    const m = map.current; if (!m || !raster || !layerBounds) return;
    const t = evidenceLayer(raster, layerBounds, { opacity: live.current.opacity }, (state) => live.current.onDrawState(state)).addTo(m);
    tile.current = t;
    return () => { t.remove(); tile.current = null; };
  }, [raster, layerBounds]);
  useEffect(() => { tile.current?.setOpacity(p.opacity); }, [p.opacity]);

  const geology = p.layer === 'geology';
  useEffect(() => {
    const m = map.current; if (!m || !geology) return;
    const t = new RockLayer({ pane: 'evidence', attribution: GEOLOGY_CREDIT, maxNativeZoom: 14, maxZoom: 19, opacity: live.current.opacity }).addTo(m);
    tile.current = t;
    let popup: L.Popup | null = null;
    const ask = async (ev: L.LeafletMouseEvent) => {
      if (live.current.tool !== 'pan') return;
      const at = ev.latlng.wrap();
      const mine = popup = L.popup({ maxWidth: 260 }).setLatLng(ev.latlng).setContent(lines('Reading the map…', [])).openOn(m);
      let content: HTMLElement;
      try {
        const rock = await rockAt(at.lat, at.lng);
        content = rock ? lines(rock.name, [rock.kind, rock.age, rock.detail]) : lines('No rock mapped here', []);
      } catch { content = lines('The rock map did not answer', ['Click again in a moment.']); }
      if (popup === mine) mine.setContent(content);
    };
    m.on('click', ask);
    return () => { m.off('click', ask); popup?.remove(); popup = null; t.remove(); tile.current = null; };
  }, [geology]);

  useEffect(() => {
    const m = map.current; if (!m || !p.deposits?.length) return;
    const g = L.layerGroup(p.deposits.map((d) => L.circleMarker(d.point, {
      pane: 'deposits', radius: 5, color: '#13201c', weight: 1.5, fillColor: d.mined ? '#ffd23f' : '#ffffff', fillOpacity: 1, bubblingMouseEvents: false, pmIgnore: true,
    }).bindTooltip(d.name).on('click', (ev) => {
      if (live.current.tool === 'inspect') live.current.onInspect(ev.latlng.lat, ev.latlng.lng);
      else L.popup({ maxWidth: 260 }).setLatLng(d.point).setContent(lines(d.name, [d.commodities, d.status], d.url ? { href: d.url, text: 'USGS record' } : null)).openOn(m);
    }))).addTo(m);
    return () => { g.remove(); };
  }, [p.deposits]);

  const overlayUrls = p.result ? p.overlays.map((k) => p.result!.layers[k]).filter(Boolean).join('\n') : '';
  useEffect(() => {
    const m = map.current; if (!m || !overlayUrls || !layerBounds) return;
    const ts = overlayUrls.split('\n').map((u) => evidenceLayer(u, layerBounds, { zIndex: 5, opacity: 0.8 }).addTo(m));
    return () => ts.forEach((t) => t.remove());
  }, [overlayUrls, layerBounds]);

  const features = p.result?.geojson;
  const showAreas = !!features && p.overlays.includes('areas');
  useEffect(() => {
    const m = map.current; if (!m || !features || !showAreas) return;
    const g = L.geoJSON(features as GeoJSON.FeatureCollection, {
      pmIgnore: true,
      style: (f) => {
        const on = f?.id === p.selectedId;
        const plain = !f?.properties?.stands_out;
        return { color: on ? '#ff7a45' : plain ? '#c9d2ce' : '#ffffff', weight: on ? 3.5 : plain ? 1.5 : 2.5, dashArray: plain ? '4 4' : undefined, fillOpacity: 0, fill: true };
      },
      onEachFeature: (f, layer) => {
        const id = String(f.id);
        layer.bindTooltip(id, { permanent: f.properties.stands_out || id === p.selectedId, direction: 'center', className: `area-label${id === p.selectedId ? ' is-selected' : ''}` });
        layer.on('click', () => { if (live.current.tool !== 'inspect') live.current.onSelect(id); });
      },
    }).addTo(m);
    return () => { g.remove(); };
  }, [features, showAreas, p.selectedId]);

  useEffect(() => {
    const m = map.current; if (!m || !p.inspectPoint) return;
    const c = L.circleMarker(p.inspectPoint, { radius: 7, color: '#fff', weight: 3, fillColor: '#a8431f', fillOpacity: 1, interactive: false }).addTo(m);
    return () => { c.remove(); };
  }, [p.inspectPoint]);

  return <div className={`h-full w-full ${p.tool === 'inspect' ? 'map-inspect' : ''}`}><div ref={box} className="h-full w-full" role="application" aria-label="Map" /></div>;
}
