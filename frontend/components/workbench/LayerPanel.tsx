'use client';

import { EVIDENCE } from '@/lib/models';
import type { AnalysisResult } from '@/lib/types';
import type { Basemap } from './MapView';

const OTHER: Record<string, [string, string]> = {
  score: ['Prospectivity score', 'All evidence combined with the chosen weights.'],
  true_color: ['Sentinel-2 natural colour', 'Median of clear images in the chosen period.'],
  swir_geology: ['Sentinel-2 rock types (SWIR)', 'Bands 12, 11 and 8. Colour differences often follow rock or alteration changes.'],
  hillshade: ['Shaded relief', 'Lit from the north-west.'],
  geology: ['Rock types', 'From published geological maps. Colours mostly follow rock age. Click the map to name the rock. Detail varies by country, and this does not affect the score.'],
};
export type DepositState = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; count: number; more: boolean };

export const layerName = (k: string) => OTHER[k]?.[0] ?? EVIDENCE[k]?.name ?? k;
export const isRamped = (k: string | null) => k === 'score' || (!!k && k in EVIDENCE);
const RAMP = 'linear-gradient(90deg,#1b0c41,#781c6d,#cf4446,#fb9b06,#fcffa4)';

export function Ramp() {
  return <div><div className="h-2.5 rounded-sm" style={{ background: RAMP }} /><div className="mt-0.5 flex justify-between text-[12px] text-soft"><span>Weaker here</span><span>Stronger here</span></div></div>;
}

interface Props {
  result: AnalysisResult; layer: string | null; onLayer: (k: string | null) => void; opacity: number; onOpacity: (v: number) => void;
  overlays: string[]; onOverlays: (v: string[]) => void; basemap: Basemap; onBasemap: (b: Basemap) => void; explain: boolean; deposits: DepositState | null;
}

export default function LayerPanel({ result, layer, onLayer, opacity, onOpacity, overlays, onOverlays, basemap, onBasemap, explain, deposits }: Props) {
  const evidence = Object.keys(result.run.weights).sort((a, b) => result.run.weights[b] - result.run.weights[a]);
  const toggle = (k: string) => onOverlays(overlays.includes(k) ? overlays.filter((x) => x !== k) : [...overlays, k]);
  const info = layer ? (OTHER[layer]?.[1] ?? EVIDENCE[layer]?.meaning) : null;
  return (
    <div className="space-y-3 text-[14px]">
      <label className="block font-medium">Show
        <select className="field mt-1 font-normal" value={layer ?? ''} onChange={(e) => onLayer(e.target.value || null)}>
          <option value="score">{layerName('score')}</option>
          <optgroup label="Evidence, strongest weight first">{evidence.map((k) => <option key={k} value={k}>{layerName(k)}</option>)}</optgroup>
          <optgroup label="Published maps"><option value="geology">{layerName('geology')}</option></optgroup>
          <optgroup label="Imagery">{['true_color', 'swir_geology', 'hillshade'].map((k) => <option key={k} value={k}>{layerName(k)}</option>)}</optgroup>
          <option value="">Basemap only</option>
        </select>
      </label>
      {isRamped(layer) && <Ramp />}
      {explain && info && <p className="hint">{info}</p>}
      {layer && <label className="block text-[13px]">Opacity<input type="range" min={0.1} max={1} step={0.05} value={opacity} onChange={(e) => onOpacity(+e.target.value)} className="block w-full" /></label>}
      <fieldset className="space-y-1"><legend className="sr-only">Overlays</legend>
        {([['areas', 'Ranked areas'], ['lineaments', 'Lineaments'], ['masked_ground', 'Ground not scored'], ['mined', 'Mapped mines'], ['deposits', 'Known deposits']] as const).map(([k, label]) => (
          <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={overlays.includes(k)} onChange={() => toggle(k)} /> {label}</label>
        ))}
        {deposits && <div className="hint pl-6" aria-live="polite">
          {deposits.status === 'loading' ? 'Looking up deposits…' : deposits.status === 'failed' ? 'The deposit database did not answer. Turn this off and on to try again.' : <>
            <p>{deposits.count === 0 ? 'None recorded within about 5 km. The list has gaps, so this does not mean there are none.' : `${deposits.more ? 'More than ' : ''}${deposits.count.toLocaleString('en')} recorded in or near this area. The list has gaps, and positions can be off by a kilometre or more.`}</p>
            {deposits.count > 0 && <p className="mt-1"><span className="block"><i className="mr-1 inline-block h-2.5 w-2.5 rounded-full border border-ink bg-[#ffd23f]" />Mined</span><span className="block"><i className="mr-1 inline-block h-2.5 w-2.5 rounded-full border border-ink bg-white" />Not recorded as mined</span></p>}
          </>}
        </div>}
      </fieldset>
      <label className="block text-[13px]">Basemap
        <select className="field mt-1" value={basemap} onChange={(e) => onBasemap(e.target.value as Basemap)}>
          <option value="satellite">Satellite</option><option value="topo">Topographic</option><option value="street">Street map</option>
        </select>
      </label>
    </div>
  );
}
