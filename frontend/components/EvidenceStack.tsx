'use client';

import { useMemo, useState } from 'react';
import demo from '@/public/demo/relincho.json';

const VIEWS = [
  { key: 'true_color', label: 'What you see', text: 'Sentinel-2 in natural colour. Bare desert, and little to tell one hill from the next.' },
  { key: 'advanced_argillic', label: 'Alunite and kaolinite', text: 'ASTER shortwave infrared. Bright ground absorbs at 2.16 µm, as acid-altered rock does.' },
  { key: 'ferric_iron', label: 'Iron oxides', text: 'Sentinel-2 red over blue. Bright ground is rusty, as weathered sulfides often are.' },
  { key: 'score', label: 'Where they agree', text: `All seven layers weighted for porphyry copper, with the ${demo.areas.length} highest-ranked areas outlined.` },
] as const;
const [W, S, E, N] = demo.bbox;

/** A real run over Relincho, one layer at a time. */
export default function EvidenceStack() {
  const [i, setI] = useState(3);
  const [hover, setHover] = useState<(typeof demo.areas)[number] | null>(null);
  const paths = useMemo(() => demo.areas.map((a) => ({
    a, d: 'M' + a.ring.map(([x, y]) => `${(((x - W) / (E - W)) * 1200).toFixed(1)} ${(((N - y) / (N - S)) * 819).toFixed(1)}`).join('L') + 'Z',
  })), []);
  return (
    <figure className="bg-ink text-white">
      <div className="mx-auto grid max-w-[1400px] lg:grid-cols-[1fr_340px]">
        <div className="relative aspect-[1200/819] max-h-[72vh] w-full overflow-hidden">
          {VIEWS.map((v, n) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={v.key} src={`/demo/${v.key}.jpg`} alt={n === i ? `${v.label}, Relincho, Chile` : ''} width={1200} height={819}
              loading={n === 3 ? 'eager' : 'lazy'} className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${n === i ? 'opacity-100' : 'opacity-0'}`} />
          ))}
          {i === 3 && (
            <svg viewBox="0 0 1200 819" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" aria-hidden="true">
              {paths.map(({ a, d }) => <path key={a.target_id} d={d} fill="#fff" fillOpacity={hover === a ? 0.25 : 0} stroke="#fff" strokeWidth={hover === a ? 4 : 2.2} onMouseEnter={() => setHover(a)} onMouseLeave={() => setHover(null)} />)}
            </svg>
          )}
        </div>
        <figcaption className="flex flex-col justify-between gap-6 p-5 lg:p-7">
          <div role="radiogroup" aria-label="Map layer" className="grid grid-cols-2 gap-1 lg:grid-cols-1">
            {VIEWS.map((v, n) => (
              <button key={v.key} role="radio" aria-checked={n === i} onClick={() => { setI(n); setHover(null); }}
                className={`rounded-md px-3.5 py-3 text-left text-[15px] ${n === i ? 'bg-white text-ink font-medium' : 'text-[#c3cfca] hover:bg-white/10'}`}>
                {v.label}{n === i && <span className="mt-1 hidden text-[14px] font-normal leading-snug text-soft lg:block">{v.text}</span>}
              </button>
            ))}
          </div>
          <p className="text-[14px] text-white lg:hidden">{VIEWS[i].text}</p>
          <p className="text-[13px] leading-relaxed text-[#c3cfca] tabular-nums">
            {hover ? <>{hover.target_id}: score {hover.score} ({hover.score_low} to {hover.score_high} with other weights), {hover.area_ha} ha</>
              : <>Relincho, Atacama, Chile. {(demo.coverage.area_ha / 100).toFixed(0)} km² analysed with {demo.run.scene_counts.sentinel2} Sentinel-2 and {demo.run.scene_counts.aster} ASTER scenes.</>}
          </p>
        </figcaption>
      </div>
    </figure>
  );
}
