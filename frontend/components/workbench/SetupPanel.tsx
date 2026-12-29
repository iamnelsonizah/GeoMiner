'use client';

import { useRef } from 'react';
import { FileUp, Pentagon, RotateCcw, Square, Trash2 } from 'lucide-react';
import { EVIDENCE, EXAMPLES, GROUPS, MODELS, type Example } from '@/lib/models';
import { MAX_HA, MIN_HA } from '@/lib/settings';
import { formatHa } from '@/lib/geo';
import type { GroupKey, Settings } from '@/lib/types';
import type { Tool } from './MapView';

interface Props {
  settings: Settings; onChange: (patch: Partial<Settings>) => void;
  areaHa: number; tool: Tool; onTool: (t: Tool) => void; onClear: () => void; onFile: (f: File) => void;
  onExample: (e: Example) => void; explain: boolean;
}

const today = () => new Date().toISOString().slice(0, 10);

export default function SetupPanel({ settings: s, onChange, areaHa, tool, onTool, onClear, onFile, onExample, explain }: Props) {
  const file = useRef<HTMLInputElement>(null);
  const model = MODELS[s.model];
  const weights = s.weights ?? model.weights;
  const total = Object.values(weights).reduce((a, b) => a + b, 0) || 1;
  const problem = areaHa > MAX_HA ? `Too large. The limit is ${formatHa(MAX_HA)} per run.` : areaHa > 0 && areaHa < MIN_HA ? `Too small. Draw at least ${MIN_HA} ha.` : null;

  return (
    <div className="divide-y divide-line">
      <section className="p-5" aria-labelledby="h-area">
        <h2 id="h-area" className="font-display text-[18px] font-semibold">Area</h2>
        {areaHa > 0 ? (
          <div className="mt-2 flex items-center justify-between gap-3">
            <p className={`text-[15px] tabular-nums ${problem ? 'text-copper' : ''}`}>{formatHa(areaHa)}{problem && <span className="block text-[13px]">{problem}</span>}</p>
            <button className="btn-plain !px-2.5" onClick={onClear}><Trash2 size={16} aria-hidden /> Clear</button>
          </div>
        ) : (
          <p className="hint mt-1">Outline the ground to study, up to 500 km².</p>
        )}
        <div className="mt-3 grid grid-cols-3 gap-2">
          <button className={`btn-plain !px-2 ${tool === 'rectangle' ? '!border-malachite !bg-malachite-wash' : ''}`} aria-pressed={tool === 'rectangle'} onClick={() => onTool(tool === 'rectangle' ? 'pan' : 'rectangle')}><Square size={16} aria-hidden /> Box</button>
          <button className={`btn-plain !px-2 ${tool === 'polygon' ? '!border-malachite !bg-malachite-wash' : ''}`} aria-pressed={tool === 'polygon'} onClick={() => onTool(tool === 'polygon' ? 'pan' : 'polygon')}><Pentagon size={16} aria-hidden /> Shape</button>
          <button className="btn-plain !px-2" onClick={() => file.current?.click()}><FileUp size={16} aria-hidden /> File</button>
          <input ref={file} type="file" accept=".geojson,.json,.kml" className="hidden" aria-label="Boundary file, GeoJSON or KML"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
        </div>
        <details className="mt-3 text-[14px]">
          <summary className="text-malachite font-medium">Start from an example</summary>
          <ul className="mt-2 space-y-1">
            {EXAMPLES.map((e) => (
              <li key={e.id}>
                <button onClick={() => onExample(e)} className="w-full rounded-md px-2.5 py-2 text-left hover:bg-ground">
                  <span className="font-medium">{e.name}</span> <span className="text-soft">{e.place}</span>
                  <span className="hint block">{e.why}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      </section>

      <section className="p-5" aria-labelledby="h-model">
        <h2 id="h-model" className="font-display text-[18px] font-semibold">Deposit model</h2>
        <div role="radiogroup" aria-labelledby="h-model" className="mt-2 -mx-2">
          {Object.entries(MODELS).map(([key, m]) => {
            const on = key === s.model;
            return (
              <label key={key} className={`flex cursor-pointer items-start gap-3 rounded-md px-2 py-2 ${on ? 'bg-malachite-wash' : 'hover:bg-ground'}`}>
                <input type="radio" name="model" className="mt-[5px]" checked={on} onChange={() => onChange({ model: key, weights: null })} />
                <span className="min-w-0 flex-1">
                  <span className="flex justify-between gap-2 text-[15px]"><span className="font-medium">{m.name}{m.experimental && <span className="block text-[13px] font-normal text-copper">Experimental</span>}</span><span className="text-soft text-[13px] pt-0.5">{m.elements}</span></span>
                  {on && (
                    <span className="hint mt-1 block space-y-1.5">
                      <span className="block">{m.description}</span>
                      {m.experimental && <span className="block text-copper">Never tested on known deposits. Use it to explore, not to decide.</span>}
                      {explain && <><span className="block"><b className="font-semibold text-ink">Look for:</b> {m.look_for}</span>
                        <span className="block"><b className="font-semibold text-ink">Watch out:</b> {m.limits}</span></>}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
      </section>

      <section className="p-5 space-y-4" aria-labelledby="h-settings">
        <h2 id="h-settings" className="font-display text-[18px] font-semibold">Settings</h2>
        <div>
          <label htmlFor="top" className="flex justify-between text-[14px] font-medium">Ground to flag <span className="tabular-nums">top {s.topPercent}%</span></label>
          <input id="top" type="range" min={1} max={20} step={1} value={s.topPercent} className="mt-2 w-full" onChange={(e) => onChange({ topPercent: +e.target.value })} />
          <p className="hint">The strongest share of your area. Each part is then checked against ordinary ground elsewhere.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-[14px] font-medium">Imagery from
            <input type="date" className="field mt-1 font-normal" min="2017-03-28" max={s.endDate} value={s.startDate} onChange={(e) => e.target.value && onChange({ startDate: e.target.value })} />
          </label>
          <label className="text-[14px] font-medium">to
            <input type="date" className="field mt-1 font-normal" min={s.startDate} max={today()} value={s.endDate} onChange={(e) => e.target.value && onChange({ endDate: e.target.value })} />
          </label>
        </div>
        <details className="text-[14px]">
          <summary className="font-medium text-malachite">Masks, minimum size and weights</summary>
          <div className="mt-3 space-y-4">
            <label className="flex gap-2.5"><input type="checkbox" className="mt-1" checked={s.maskVegetation} onChange={(e) => onChange({ maskVegetation: e.target.checked })} />
              <span>Mask vegetation<span className="hint block">Plants hide rock and mimic clay in the ratios.</span></span></label>
            <label className="flex gap-2.5"><input type="checkbox" className="mt-1" checked={s.excludeMines} onChange={(e) => onChange({ excludeMines: e.target.checked })} />
              <span>Set aside mapped mines<span className="hint block">Turn off to study a known deposit that has been mined.</span></span></label>
            <label className="block font-medium">Smallest area to report, ha
              <input type="number" min={0.5} max={100} step={0.5} className="field mt-1 font-normal" value={s.minAreaHa}
                onChange={(e) => { const v = +e.target.value; if (v >= 0.5 && v <= 100) onChange({ minAreaHa: v }); }} />
            </label>
            <div>
              <div className="flex items-center justify-between"><h3 className="font-medium">Evidence weights</h3>
                {s.weights && <button className="flex items-center gap-1 text-[13px] text-malachite" onClick={() => onChange({ weights: null })}><RotateCcw size={14} aria-hidden /> Reset</button>}</div>
              <p className="hint">Relative. They are rescaled to 100%.</p>
              {(Object.keys(GROUPS) as GroupKey[]).map((g) => (
                <fieldset key={g} className="mt-3"><legend className="text-[13px] font-semibold">{GROUPS[g]}</legend>
                  {Object.entries(EVIDENCE).filter(([, e]) => e.group === g).map(([k, e]) => (
                    <label key={k} className="mt-1.5 block text-[13px]">
                      <span className="flex justify-between text-soft"><span>{e.name}</span><span className="tabular-nums text-ink">{Math.round(((weights[k] ?? 0) / total) * 100)}%</span></span>
                      <input type="range" min={0} max={0.6} step={0.05} value={weights[k] ?? 0} className="w-full"
                        onChange={(ev) => {
                          const next = { ...weights, [k]: +ev.target.value };
                          if (Object.values(next).some((v) => v > 0)) onChange({ weights: next });
                        }} />
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
          </div>
        </details>
      </section>
    </div>
  );
}
