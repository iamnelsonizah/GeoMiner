'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, Copy, Crosshair, Download, TriangleAlert, X } from 'lucide-react';
import type { AnalysisResult, FieldNote, FieldNotes, FieldStatus, FollowUpArea, PointReading } from '@/lib/types';

import { formatHa, formatPoint } from '@/lib/geo';
import { openReport, saveCsv, saveDxf, saveGeoJson, saveKml, saveSettings } from '@/lib/exports';
import { rockAt, type Rock } from '@/lib/context';
import { EvidenceBars, ScoreRange, Spectrum } from './Charts';

const TIERS: Record<number, string> = {
  1: 'Alteration and iron oxides are both unusual compared with ordinary ground, and the result holds when the weights change.',
  2: 'Stronger than ordinary ground, but not in both kinds of evidence, or it depends on the exact weights.',
  3: 'No stronger than ordinary dry ground elsewhere. It is only the strongest here.',
};
const FIELD: [FieldStatus, string][] = [['unchecked', 'Not checked'], ['supported', 'Supported'], ['rejected', 'Rejected']];

interface Props {
  result: AnalysisResult; saved: boolean; stale: boolean; explain: boolean;
  selected: FollowUpArea | null; onSelect: (a: FollowUpArea | null) => void; onZoom: (a: FollowUpArea) => void;
  notes: FieldNotes; onNote: (id: string, note: FieldNote) => void;
  reading: PointReading | null; onCloseReading: () => void;
  onGeoTiff: () => Promise<void>;
}

export default function ResultsPanel(p: Props) {
  const { result: r } = p;
  const found = r.ordinary_check.stands_out;
  const judged = r.ordinary_check.checkable;
  const [tab, setTab] = useState<'areas' | 'ground'>('areas');
  if (p.reading) return <Reading reading={p.reading} result={r} explain={p.explain} onClose={p.onCloseReading} />;
  if (p.selected) return <Detail key={p.selected.target_id} {...p} area={p.selected} />;

  return (
    <div>
      <header className="p-5 pb-3">
        <h2 className="font-display text-[22px] font-semibold leading-tight">{!judged ? 'Too small to judge' : found === 0 ? 'Nothing stands out here' : `${found} ${found === 1 ? 'area stands' : 'areas stand'} out`}</h2>
        {!judged && <p className="mt-2 text-[15px] leading-relaxed">There is not enough flagged ground to tell a real signal from chance. The ranking below only compares places inside your area.</p>}
        {judged && found === 0 && <p className="mt-2 text-[15px] leading-relaxed">No area here is clearly stronger than ordinary dry ground. That does not prove the ground is barren: ore can be buried or give no surface signal.</p>}
        <p className="hint mt-1">{r.run.model_name}, {formatHa(r.coverage.area_ha)}. Scores rank ground within this area only. They are not probabilities.</p>
        {p.saved && <p className="hint mt-1">Saved example, analysed on {new Date(r.run.generated_at_utc).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.</p>}
        {p.stale && <p className="mt-3 rounded-md bg-copper-wash px-3 py-2 text-[13px] text-copper">You have changed the settings since this run. Run again to update.</p>}
        {r.warnings.map((w) => (
          <p key={w} className="mt-3 flex gap-2 rounded-md bg-copper-wash px-3 py-2 text-[13px] leading-snug text-copper"><TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden /> {w}</p>
        ))}
        <ExportMenu result={r} notes={p.notes} onGeoTiff={p.onGeoTiff} />
      </header>
      <div role="tablist" className="flex gap-5 border-b border-line px-5">
        {([['areas', 'Areas'], ['ground', 'Ground and method']] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`-mb-px border-b-2 py-2.5 text-[14px] font-medium ${tab === k ? 'border-malachite text-ink' : 'border-transparent text-soft hover:text-ink'}`}>{label}</button>
        ))}
      </div>
      {tab === 'areas' ? <AreaList {...p} /> : <Ground result={r} explain={p.explain} />}
    </div>
  );
}

function AreaList({ result: r, onSelect, notes, explain }: Props) {
  const standing = r.targets.filter((t) => t.stands_out);
  const ordinary = r.targets.filter((t) => !t.stands_out);
  const c = r.ordinary_check;
  const rows = (areas: FollowUpArea[]) => (
      <ul className="py-2">
        {areas.map((t) => {
          const status = notes[t.target_id]?.status;
          return (
            <li key={t.target_id}>
              <button onClick={() => onSelect(t)} className="grid w-full grid-cols-[40px_1fr_44px] items-center gap-x-3 px-5 py-2.5 text-left hover:bg-ground">
                <span className="font-semibold tabular-nums">{t.target_id}</span>
                <ScoreRange area={t} cutoff={r.run.score_cutoff} />
                <span className="text-right font-semibold tabular-nums">{t.score.toFixed(0)}</span>
                <span className="hint col-start-2 col-end-4">{t.stands_out ? `Tier ${t.tier}, ` : ''}{formatHa(t.area_ha)}{t.ordinary_index !== null ? `, beats ${t.ordinary_index.toFixed(0)}% of ordinary ground${t.too_small ? ', but small' : ''}` : ''}{status && status !== 'unchecked' ? `. ${status === 'supported' ? 'Supported' : 'Rejected'} in the field` : ''}</span>
              </button>
            </li>
          );
        })}
      </ul>
  );
  return (
    <div>
      {explain && standing.length > 0 && <p className="hint px-5 pt-3">The dot is the score within this area. The bar shows how far it moves when the weights change. The tick is the cut-off.</p>}
      {explain && standing.length > 0 && <p className="hint px-5 pt-2">Standing out is not proof. In our test, {c.false_alarms} of {c.test_places} randomly chosen dry places also had something that stood out.</p>}
      {standing.length > 0 && rows(standing)}
      {ordinary.length > 0 && (
        <details className="border-t border-line py-4 text-[14px]">
          <summary className="px-5 font-medium">{ordinary.length} {ordinary.length === 1 ? 'area' : 'areas'} that {ordinary.length === 1 ? 'does' : 'do'} not stand out</summary>
          <p className="hint mt-1 px-5">Among the strongest here, but unremarkable next to {c.reference_places} randomly chosen dry places, or too small to trust. To stand out, an area must beat {c.limit}% of that ground and cover {c.min_footprint_ha} ha.</p>
          {rows(ordinary)}
        </details>
      )}
      {r.excluded_targets.length > 0 && (
        <details className="border-t border-line px-5 py-4 text-[14px]">
          <summary className="font-medium">{r.excluded_targets.length} set aside on mapped mines</summary>
          <p className="hint mt-1">At least 20% of each overlaps a mine outline from Maus et al. (2022).</p>
          <ul className="mt-2 space-y-1 tabular-nums">
            {r.excluded_targets.map((t) => <li key={t.target_id}><button className="w-full rounded px-1 py-1 text-left hover:bg-ground" onClick={() => onSelect(t)}>{t.target_id}: score {t.score.toFixed(0)}, {formatHa(t.area_ha)}, {t.mined_overlap_pct}% mined</button></li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

function Ground({ result: { coverage: c, run }, explain }: { result: AnalysisResult; explain: boolean }) {
  const rows: [string, string][] = [
    ['Scored', `${c.scored_pct}%`],
    [run.mask_vegetation ? 'Vegetation, masked' : 'Vegetation, not masked', `${c.vegetated_pct}%`],
    ['Water, masked', `${c.water_pct}%`], ['Buildings and crops, masked', `${c.built_or_crop_pct}%`],
    ['No clear view', `${c.no_clear_view_pct}%`], ['Mapped mines', `${c.mined_pct}%`],
  ];
  return (
    <div className="space-y-6 p-5 text-[14px]">
      <section>
        <h3 className="font-semibold">Ground covered</h3>
        {explain && <p className="hint">Masked ground was not assessed. That is different from finding nothing there. Categories can overlap.</p>}
        <dl className="mt-2">{rows.map(([k, v]) => <div key={k} className="flex justify-between border-b border-line py-1.5"><dt className="text-soft">{k}</dt><dd className="tabular-nums">{v}</dd></div>)}</dl>
      </section>
      <section>
        <h3 className="font-semibold">Images used</h3>
        <p className="mt-1 text-soft">{run.scene_counts.sentinel2} Sentinel-2 scenes, {run.start_date} to {run.end_date}. {run.aster_used ? `${run.scene_counts.aster} ASTER scenes, 2000 to 2008, covering ${c.aster_pct}% of usable ground.` : 'ASTER was not used.'}</p>
      </section>
      <section>
        <h3 className="font-semibold">Weights applied</h3>
        <EvidenceWeights weights={run.weights} />
      </section>
      <p className="hint">Analysed on a {run.grid.scale_m} m grid in {run.grid.crs}. Outlines follow pixels, not surveyed boundaries. <a href="/methods" target="_blank" className="text-malachite underline">Read the full method</a></p>
    </div>
  );
}

function EvidenceWeights({ weights }: { weights: Record<string, number> }) {
  return <div className="mt-2"><EvidenceBars weights={weights} explain={false} values={Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Math.round(v * 100)]))} /></div>;
}

function MappedRock({ point: [lat, lon], explain }: { point: [number, number]; explain: boolean }) {
  const [rock, setRock] = useState<Rock | null | 'loading' | 'failed'>('loading');
  useEffect(() => {
    let live = true;
    rockAt(lat, lon).then((r) => live && setRock(r), () => live && setRock('failed'));
    return () => { live = false; };
  }, [lat, lon]);
  return (
    <section className="mt-6 text-[14px]">
      <h3 className="font-display text-[18px] font-semibold">Mapped rock</h3>
      {rock === 'loading' ? <p className="text-soft">Looking up the geological map…</p> : rock === 'failed' ? <p className="text-soft">The geological map did not answer. Open this area again to retry.</p>
        : !rock ? <p className="text-soft">No rock is mapped at this point.</p> : <>
          <p className="mt-1 text-[15px]">{rock.name}{rock.age && `, ${rock.age}`}</p>
          {rock.kind && <p className="text-soft">{rock.kind}</p>}
          <p className="hint mt-1">{rock.detail && `${rock.detail}. `}{explain && 'Read at the location above. It is not part of the score.'}</p>
          {rock.source && <details className="hint mt-1"><summary>Source map</summary><p className="mt-1">{rock.source} Via Macrostrat, CC BY 4.0.</p></details>}
        </>}
    </section>
  );
}

function Detail({ area: a, result, onSelect, onZoom, notes, onNote, explain }: Props & { area: FollowUpArea }) {
  const [copied, setCopied] = useState(false);
  const field = notes[a.target_id] ?? { status: 'unchecked' as const, note: '' };
  const excluded = a.rank === null;
  return (
    <article className="p-5">
      <button className="-ml-1 flex items-center gap-1.5 text-[14px] text-malachite" onClick={() => onSelect(null)}><ArrowLeft size={16} aria-hidden /> All areas</button>
      <h2 className="mt-3 font-display text-[26px] font-semibold leading-tight">{a.target_id}</h2>
      <p className="text-soft text-[14px]">{excluded ? `Set aside: ${a.mined_overlap_pct}% overlaps a mapped mine` : `${a.stands_out ? `Stands out, tier ${a.tier}` : a.too_small ? 'Too small to stand out' : 'Ordinary ground'}. Rank ${a.rank} of ${result.targets.length}`}</p>
      {!excluded && <p className="hint mt-1">{a.too_small ? `Unusual readings, but under ${result.ordinary_check.min_footprint_ha} ha. Patches this small often reach high values by chance.` : TIERS[a.tier]}</p>}
      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-[14px]">
        <div><dt className="text-soft">Score</dt><dd className="font-display text-[28px] font-semibold leading-none tabular-nums">{a.score}<span className="text-[15px] text-soft"> of 100</span></dd></div>
        <div><dt className="text-soft">Beats ordinary ground</dt><dd className="font-display text-[28px] font-semibold leading-none tabular-nums">{a.ordinary_index === null ? <span className="text-[15px]">Not compared</span> : `${a.ordinary_index.toFixed(0)}%`}</dd></div>
        <div><dt className="text-soft">With other weights</dt><dd className="pt-1 text-[16px] tabular-nums">{a.score_low} to {a.score_high}</dd></div>
        <div><dt className="text-soft">Size</dt><dd className="tabular-nums">{formatHa(a.area_ha)}</dd></div>
        <div><dt className="text-soft">Mean elevation</dt><dd className="tabular-nums">{a.elevation_m === null ? 'No data' : `${a.elevation_m.toLocaleString('en')} m`}</dd></div>
      </dl>
      <p className="hint mt-3">Stays above the cut-off in {a.stability_pct}% of 400 trials with changed weights. This tests the weights, not the measurements.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn-plain" onClick={() => onZoom(a)}><Crosshair size={16} aria-hidden /> Zoom to area</button>
        <button className="btn-plain" onClick={() => navigator.clipboard.writeText(a.point.join(', ')).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })}><Copy size={16} aria-hidden /> {copied ? 'Copied' : 'Copy location'}</button>
      </div>
      <p className="mt-2 text-[13px] text-soft tabular-nums">{formatPoint(a.point)}</p>
      <MappedRock key={a.point.join()} point={a.point} explain={explain} />
      <h3 className="mt-6 mb-3 font-display text-[18px] font-semibold">Why it ranks here</h3>
      <EvidenceBars values={a.evidence} contributions={a.contributions} ordinary={a.ordinary_ranks} weights={result.run.weights} explain={explain} />
      <h3 className="mt-6 font-display text-[18px] font-semibold">Field check</h3>
      <p className="hint">Yours to fill in. Saved in this browser and included in exports.</p>
      <div className="mt-2 flex gap-2" role="radiogroup" aria-label="Field check result">
        {FIELD.map(([k, label]) => (
          <button key={k} role="radio" aria-checked={field.status === k} onClick={() => onNote(a.target_id, { ...field, status: k })}
            className={`btn-plain flex-1 !px-2 !text-[13px] ${field.status === k ? '!border-malachite !bg-malachite-wash' : ''}`}>{label}</button>
        ))}
      </div>
      <textarea aria-label="Field notes" placeholder="Rock type, alteration seen, sample numbers" value={field.note} rows={3} maxLength={2000}
        onChange={(e) => onNote(a.target_id, { ...field, note: e.target.value })} className="field mt-2 py-2" />
    </article>
  );
}

function Reading({ reading: q, result, explain, onClose }: { reading: PointReading; result: AnalysisResult; explain: boolean; onClose: () => void }) {
  return (
    <article className="p-5">
      <div className="flex items-start justify-between"><h2 className="font-display text-[22px] font-semibold leading-tight">Point reading</h2>
        <button onClick={onClose} aria-label="Close point reading" className="p-1.5 -m-1 rounded hover:bg-ground"><X size={18} /></button></div>
      <p className="text-[13px] text-soft tabular-nums">{formatPoint([q.lat, q.lon])}{q.elevation_m !== null && `, ${q.elevation_m.toLocaleString('en')} m`}</p>
      <p className="mt-3 text-[15px]">{q.scored ? <>Score <b className="font-semibold tabular-nums">{q.score}</b>. The cut-off is {result.run.score_cutoff}.</> : 'This spot was masked, so it has no score.'}</p>
      <div className="mt-5"><Spectrum reading={q} /></div>
      {q.scored && <div className="mt-5"><EvidenceBars values={q.evidence} weights={result.run.weights} explain={explain} /></div>}
    </article>
  );
}

function ExportMenu({ result: r, notes, onGeoTiff }: { result: AnalysisResult; notes: FieldNotes; onGeoTiff: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const items: [string, string, () => void][] = [
    ['GeoJSON', 'QGIS, ArcGIS', () => saveGeoJson(r, notes)], ['KML', 'Google Earth', () => saveKml(r)],
    ['CSV', 'Spreadsheets, one row per area', () => saveCsv(r, notes)], ['DXF', `CAD, Leapfrog. Metres, ${r.run.grid.crs}`, () => saveDxf(r)],
    ['Run record', 'Every setting and limit, as JSON', () => saveSettings(r)],
  ];
  return (
    <div className="mt-4 flex gap-2">
      <button className="btn-primary flex-1" onClick={() => openReport(r, notes)}>Open report</button>
      <details className="relative flex-1 group">
        <summary className="btn-plain w-full list-none [&::-webkit-details-marker]:hidden"><Download size={16} aria-hidden /> Download</summary>
        <ul className="absolute right-0 z-30 mt-1 w-72 rounded-md border border-line bg-sheet py-1 shadow-lg" onClick={(e) => (e.currentTarget.parentElement as HTMLDetailsElement).removeAttribute('open')}>
          {items.map(([name, use, go]) => <li key={name}><button onClick={go} className="w-full px-3.5 py-2 text-left text-[14px] hover:bg-ground">{name}<span className="hint block">{use}</span></button></li>)}
          <li><button disabled={busy} onClick={async () => { setBusy(true); try { await onGeoTiff(); } finally { setBusy(false); } }} className="w-full px-3.5 py-2 text-left text-[14px] hover:bg-ground">{busy ? 'Preparing GeoTIFF…' : 'GeoTIFF'}<span className="hint block">Score and every layer, 32-bit</span></button></li>
        </ul>
      </details>
    </div>
  );
}
