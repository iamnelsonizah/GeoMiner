'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Layers, Link2, Map as MapIcon, MousePointerClick, Play, SlidersHorizontal, Square, X } from 'lucide-react';
import Logo from '@/components/Logo';
import SetupPanel from '@/components/workbench/SetupPanel';
import ResultsPanel from '@/components/workbench/ResultsPanel';
import LayerPanel, { Ramp, isRamped, layerName, type DepositState } from '@/components/workbench/LayerPanel';
import PlaceSearch from '@/components/workbench/PlaceSearch';
import type { Basemap, DrawState, Tool, View } from '@/components/workbench/MapView';
import { checkServer, geotiffLink, inspectPoint, loadExample, runAnalysis, type ServerState } from '@/lib/api';
import { areaHa, boundsOf, fromBbox, parseBoundary, formatHa } from '@/lib/geo';
import { knownDeposits, type Deposits } from '@/lib/context';
import { EXAMPLES, MODELS, type Example } from '@/lib/models';
import { MAX_HA, MIN_HA, decodeShare, defaultSettings, encodeShare, settingsOf, toPayload } from '@/lib/settings';
import type { AnalysisResult, AreaGeometry, FieldNote, FieldNotes, FollowUpArea, PointReading, Settings } from '@/lib/types';

const MapView = dynamic(() => import('@/components/workbench/MapView'), { ssr: false, loading: () => <div className="h-full bg-[#cdd5d1]" /> });

const SERVER_TEXT: Record<Exclude<ServerState, 'ready' | 'checking'>, string> = {
  offline: 'The analysis server is not responding. You can set up a run, but not start it yet.',
  outdated: 'The analysis server is running an older version. It needs updating before you can run an analysis.',
};

type Pane = 'setup' | 'map' | 'results';

export default function Workbench() {
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [area, setArea] = useState<AreaGeometry | null>(null);
  const [tool, setTool] = useState<Tool>('pan');
  const [view, setView] = useState<View>({ key: 0, bounds: [-125, -45, 150, 55] });
  const [server, setServer] = useState<ServerState>('checking');
  const [run, setRun] = useState<{ result: AnalysisResult; area: AreaGeometry; settings: Settings; key: string; saved: boolean } | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<FollowUpArea | null>(null);
  const [reading, setReading] = useState<PointReading | null>(null);
  const [point, setPoint] = useState<[number, number] | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [notes, setNotes] = useState<FieldNotes>({});
  const [layer, setLayer] = useState<string | null>('score');
  const [opacity, setOpacity] = useState(0.7);
  const [overlays, setOverlays] = useState<string[]>(['areas']);
  const [found, setFound] = useState<{ area: AreaGeometry; deposits: Deposits | null } | null>(null);
  const [basemap, setBasemap] = useState<Basemap>('satellite');
  const [layersOpen, setLayersOpen] = useState(false);
  const [drawState, setDrawState] = useState<DrawState>('idle');
  const [explain, setExplain] = useState(true);
  const [pane, setPane] = useState<Pane>('setup');
  const [copied, setCopied] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const inspectSeq = useRef(0);
  const exampleSeq = useRef(0);

  const goTo = useCallback((bounds: View['bounds']) => setView((v) => ({ key: v.key + 1, bounds })), []);
  const ha = useMemo(() => areaHa(area), [area]);
  const key = useMemo(() => (area ? JSON.stringify(toPayload(area, settings)) : ''), [area, settings]);
  const areaOk = ha >= MIN_HA && ha <= MAX_HA;
  const running = startedAt !== null;

  const show = useCallback((result: AnalysisResult, used: { area: AreaGeometry; settings: Settings }, saved: boolean) => {
    const runKey = JSON.stringify(toPayload(used.area, used.settings));
    inspectSeq.current++;
    setRun({ result, ...used, key: runKey, saved });
    setSelected(null); setReading(null); setPoint(null); setInspecting(false);
    setLayer('score'); setOverlays(['areas']);
    goTo(boundsOf(used.area));
    let kept: FieldNotes = {};
    try { kept = JSON.parse(localStorage.getItem(`geominer_notes:${runKey}`) ?? '{}'); } catch { /* unreadable notes are ignored */ }
    setNotes(kept);
    setPane('results');
  }, [goTo]);

  const openExample = useCallback(async (e: Example) => {
    const id = ++exampleSeq.current;
    const exampleArea = fromBbox(e.bbox);
    abort.current?.abort();
    setArea(exampleArea); setSettings({ ...defaultSettings(), model: e.model }); setMessage(null); setTool('pan'); goTo(e.bbox);
    try {
      const result = await loadExample(e.id);
      if (id !== exampleSeq.current) return;
      const used = settingsOf(result.run);
      setSettings(used);
      show(result, { area: exampleArea, settings: used }, true);
    } catch {
      if (id === exampleSeq.current) setMessage('The saved result did not load. Choose Analyse this area to run it instead.');
    }
  }, [goTo, show]);

  // Known deposits are looked up only when someone turns them on.
  const depositArea = run && overlays.includes('deposits') ? run.area : null;
  useEffect(() => {
    if (!depositArea) return;
    let live = true;
    knownDeposits(depositArea).then((deposits) => live && setFound({ area: depositArea, deposits }), () => live && setFound({ area: depositArea, deposits: null }));
    return () => { live = false; };
  }, [depositArea]);
  const here = depositArea && found?.area === depositArea ? found : null;
  const depositState: DepositState | null = !depositArea ? null : !here ? { status: 'loading' } : !here.deposits ? { status: 'failed' }
    : { status: 'ready', count: here.deposits.list.length, more: here.deposits.more };

  // Restore saved preferences and any shared link once the browser is available.
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    setExplain(localStorage.getItem('geominer_explain') !== 'off');
    setLayersOpen(window.innerWidth >= 1500); // on smaller screens the open panel hides too much of the map
    const shared = decodeShare(window.location.hash);
    const example = EXAMPLES.find((e) => `#example=${e.id}` === window.location.hash);
    if (shared) { setArea(shared.area); setSettings(shared.settings); goTo(boundsOf(shared.area)); }
    else if (example) openExample(example);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [goTo, openExample]);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const state = await checkServer();
      if (!live) return;
      setServer(state);
      if (state !== 'ready') timer = setTimeout(poll, 30000);
    };
    poll();
    return () => { live = false; clearTimeout(timer); };
  }, []);

  useEffect(() => () => abort.current?.abort(), []);

  const takeArea = (g: AreaGeometry, zoom = true) => { exampleSeq.current++; setArea(g); setMessage(null); if (zoom) goTo(boundsOf(g)); };

  const onFile = async (f: File) => {
    if (f.size > 5e6) return setMessage('That file is over 5 MB. Export only the boundary and try again.');
    try { takeArea(parseBoundary(f.name, await f.text())); } catch (e) { setMessage((e as Error).message.startsWith('bad') ? 'The coordinates in this file could not be read.' : (e as Error).message); }
  };

  const start = async () => {
    if (!area || !areaOk || running) return;
    const used = { area, settings };
    exampleSeq.current++;
    const controller = new AbortController();
    abort.current = controller;
    setStartedAt(Date.now()); setMessage(null); setTool('pan');
    try {
      const result = await runAnalysis(area, settings, controller.signal);
      if (controller.signal.aborted) return;
      show(result, used, false);
    } catch (e) {
      if (!controller.signal.aborted) setMessage((e as Error).message);
    } finally { setStartedAt(null); }
  };

  const onNote = (id: string, note: FieldNote) => {
    if (!run) return;
    const next = { ...notes, [id]: note };
    setNotes(next);
    try { localStorage.setItem(`geominer_notes:${run.key}`, JSON.stringify(next)); } catch { setMessage('This browser could not save your note. Export before closing the page.'); }
  };

  const onInspect = async (lat: number, lon: number) => {
    if (!run) return;
    const id = ++inspectSeq.current;
    setPoint([lat, lon]); setInspecting(true); setMessage(null);
    try {
      const r = await inspectPoint(run.area, run.settings, lat, lon);
      if (id !== inspectSeq.current) return;
      setReading(r); setPane('results');
    } catch (e) { if (id === inspectSeq.current) setMessage((e as Error).message); }
    finally { if (id === inspectSeq.current) setInspecting(false); }
  };

  const onGeoTiff = async () => {
    if (!run) return;
    try { window.location.assign((await geotiffLink(run.area, run.settings)).url); } catch (e) { setMessage((e as Error).message); }
  };

  const share = async () => {
    if (!area) return;
    const url = `${window.location.origin}${window.location.pathname}#${encodeShare(area, settings)}`;
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { window.history.replaceState(null, '', url); setMessage('The link is now in the address bar. Copy it from there.'); }
  };

  const select = (id: string) => {
    const all = run ? [...run.result.targets, ...run.result.excluded_targets] : [];
    setReading(null); setPoint(null); setSelected(all.find((t) => t.target_id === id) ?? null); setPane('results');
  };
  const zoomTo = (t: FollowUpArea) => {
    const f = run?.result.geojson.features.find((x) => x.id === t.target_id);
    const [lat, lon] = t.point;
    goTo(f ? boundsOf(f.geometry) : [lon - 0.01, lat - 0.01, lon + 0.01, lat + 0.01]);
    if (window.innerWidth < 1024) setPane('map');
  };

  const blocked = !area ? 'Outline an area first' : ha > MAX_HA ? 'Area is too large' : ha < MIN_HA ? 'Area is too small' : server === 'offline' || server === 'outdated' ? 'Server unavailable' : null;
  const runButton = running
    ? <button className="btn-plain w-full" onClick={() => abort.current?.abort()}><Square size={14} aria-hidden /> Stop</button>
    : <button className="btn-primary w-full !min-h-11 !text-[15px]" disabled={!!blocked} onClick={start}><Play size={16} aria-hidden /> {blocked ?? 'Analyse this area'}</button>;

  return (
    <div className="fixed inset-0 flex h-[100dvh] flex-col bg-sheet">
      <header className="flex h-14 shrink-0 items-center gap-4 border-b border-line px-4">
        <Logo />
        <p className="hidden min-w-0 flex-1 truncate text-[14px] text-soft md:block">{area ? `${MODELS[settings.model].name}, ${formatHa(ha)}` : ''}</p>
        <div className="ml-auto flex items-center gap-1 sm:gap-3 text-[14px]">
          <label className="flex min-h-10 cursor-pointer items-center gap-2 px-1"><input type="checkbox" checked={explain} onChange={(e) => { setExplain(e.target.checked); localStorage.setItem('geominer_explain', e.target.checked ? 'on' : 'off'); }} /> Explain<span className="hidden sm:inline -ml-1">terms</span></label>
          <Link href="/methods" className="hidden px-1 hover:text-malachite sm:block">Methods</Link>
          <button className="btn-plain" disabled={!area} onClick={share}><Link2 size={16} aria-hidden /><span className="hidden sm:inline">{copied ? 'Link copied' : 'Copy link'}</span><span className="sr-only sm:hidden">Copy link</span></button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <aside className={`${pane === 'setup' ? 'flex' : 'hidden'} w-full shrink-0 flex-col border-r border-line bg-sheet lg:flex lg:w-[340px]`} aria-label="Set up">
          <div className="min-h-0 flex-1 overflow-y-auto">
            <SetupPanel settings={settings} onChange={(patch) => setSettings((s) => ({ ...s, ...patch }))} areaHa={ha} tool={tool}
              onTool={(t) => { setTool(t); if (t !== 'pan') setPane('map'); }} onClear={() => { exampleSeq.current++; setArea(null); }} onFile={onFile} onExample={openExample} explain={explain} />
          </div>
          <div className="shrink-0 border-t border-line p-4">
            {(server === 'offline' || server === 'outdated') && <p className="mb-3 text-[13px] leading-snug text-copper">{SERVER_TEXT[server]}</p>}
            {runButton}
          </div>
        </aside>

        <main className={`${pane === 'map' ? 'block' : 'hidden'} relative min-w-0 flex-1 lg:block`}>
          <div className="absolute inset-0 z-0">
            <MapView area={area} onArea={(g) => takeArea(g, false)} tool={tool} onToolDone={() => setTool('pan')} onInspect={onInspect} inspectPoint={point}
              result={run?.result ?? null} layer={layer} opacity={opacity} overlays={overlays} deposits={here?.deposits?.list ?? null} selectedId={selected?.target_id ?? null} onSelect={select} basemap={basemap} view={view} onDrawState={setDrawState} />
          </div>
          <div className="pointer-events-none absolute inset-3 z-10 flex flex-col items-start gap-2">
            <div className="pointer-events-auto w-full max-w-[300px] relative z-20"><PlaceSearch onGo={goTo} /></div>
            {run && (
              <div className="pointer-events-auto max-h-[calc(100%-52px)] w-[250px] overflow-y-auto rounded-md border border-line bg-sheet shadow-sm">
                <button className="flex min-h-10 w-full items-center gap-2 px-3 text-left text-[14px] font-medium" aria-expanded={layersOpen} onClick={() => setLayersOpen(!layersOpen)}>
                  <Layers size={16} aria-hidden /><span className="min-w-0 flex-1 truncate">{layersOpen ? 'Map layers' : layer ? layerName(layer) : 'Basemap only'}</span><ChevronDown size={16} className={layersOpen ? 'rotate-180' : ''} aria-hidden />
                </button>
                {!layersOpen && isRamped(layer) && <div className="px-3 pb-2"><Ramp /></div>}
                {layersOpen && <div className="px-3 pb-3"><LayerPanel result={run.result} layer={layer} onLayer={setLayer} opacity={opacity} onOpacity={setOpacity} overlays={overlays} onOverlays={setOverlays} basemap={basemap} onBasemap={setBasemap} explain={explain} deposits={depositState} /></div>}
              </div>
            )}
            {run && (
              <button className={`btn-plain pointer-events-auto shadow-sm ${tool === 'inspect' ? '!border-malachite !bg-malachite-wash' : ''}`} aria-pressed={tool === 'inspect'} onClick={() => setTool(tool === 'inspect' ? 'pan' : 'inspect')}><MousePointerClick size={16} aria-hidden /> Read a point</button>
            )}
          </div>
          <div className="pointer-events-none absolute inset-x-3 bottom-8 z-10 flex flex-col items-center gap-2" aria-live="polite">
            {tool === 'rectangle' && <Tip>Click two opposite corners.</Tip>}
            {tool === 'polygon' && <Tip>Click each corner. Click the first one again to finish.</Tip>}
            {tool === 'inspect' && <Tip>{inspecting ? 'Reading this point…' : 'Click inside the area to read its measurements.'}</Tip>}
            {tool === 'pan' && run && !running && !layersOpen && layer === 'geology' && <Tip>Click the map to name the rock.</Tip>}
            {!running && run && drawState === 'drawing' && <Tip>Drawing the layer…</Tip>}
            {!running && run && drawState === 'failed' && <Tip>Parts of this layer did not load. Gaps are missing pictures, not weak ground. Move the map to try again.</Tip>}
            {running && <Progress since={startedAt} />}
          </div>
        </main>

        {run && (
          <aside className={`${pane === 'results' ? 'block' : 'hidden'} w-full shrink-0 overflow-y-auto border-l border-line bg-sheet lg:block lg:w-[380px]`} aria-label="Results">
            <ResultsPanel result={run.result} saved={run.saved} stale={run.key !== key} explain={explain} selected={selected} onSelect={(a) => (a ? select(a.target_id) : setSelected(null))} onZoom={zoomTo}
              notes={notes} onNote={onNote} reading={reading} onCloseReading={() => { setReading(null); setPoint(null); }} onGeoTiff={onGeoTiff} />
          </aside>
        )}

        {message && (
          <div role="alert" className="absolute inset-x-3 top-3 z-40 mx-auto flex max-w-lg items-start gap-3 rounded-md border border-copper bg-copper-wash px-4 py-3 text-[14px] text-copper shadow-lg">
            <p className="flex-1">{message}</p><button onClick={() => setMessage(null)} aria-label="Dismiss" className="-m-1 p-1"><X size={16} /></button>
          </div>
        )}
      </div>

      <nav className="grid shrink-0 grid-cols-3 border-t border-line pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Panels">
        {([['setup', 'Set up', SlidersHorizontal], ['map', 'Map', MapIcon], ['results', running ? 'Working…' : 'Results', Layers]] as const).map(([k, label, Icon]) => (
          <button key={k} disabled={k === 'results' && !run} aria-current={pane === k} onClick={() => setPane(k)}
            className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[13px] disabled:text-[#93a09b] ${pane === k ? 'font-semibold text-malachite' : 'text-soft'}`}><Icon size={18} aria-hidden /> {label}</button>
        ))}
      </nav>
    </div>
  );
}

function Tip({ children }: { children: React.ReactNode }) {
  return <p className="rounded-md bg-ink px-3.5 py-2 text-[14px] text-white shadow-lg">{children}</p>;
}

function Progress({ since }: { since: number }) {
  const [s, setS] = useState(0);
  useEffect(() => { const t = setInterval(() => setS(Math.floor((Date.now() - since) / 1000)), 1000); return () => clearInterval(t); }, [since]);
  return <Tip><span className="tabular-nums">Processing satellite images, {s} s.</span> {s < 90 ? 'Usually about a minute.' : 'Taking longer than usual.'}</Tip>;
}
