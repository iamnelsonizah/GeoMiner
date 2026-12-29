'use client';

import { useState } from 'react';
import { EVIDENCE, GROUPS } from '@/lib/models';
import type { FollowUpArea, GroupKey, PointReading } from '@/lib/types';

/** One bar per layer: length is how strong, the figure beside it is what it adds. */
export function EvidenceBars({ values, contributions, ordinary, weights, explain }: {
  values: Record<string, number | null>; contributions?: Record<string, number>; ordinary?: Record<string, number>; weights: Record<string, number>; explain: boolean;
}) {
  const groups = (Object.keys(GROUPS) as GroupKey[])
    .map((g) => ({ g, keys: Object.keys(weights).filter((k) => EVIDENCE[k].group === g).sort((a, b) => weights[b] - weights[a]) }))
    .filter((x) => x.keys.length);
  return (
    <div className="space-y-4">
      {groups.map(({ g, keys }) => (
        <section key={g}>
          <h4 className="text-[13px] font-semibold mb-1.5">{GROUPS[g]}</h4>
          <ul className="space-y-2">
            {keys.map((k) => {
              const v = values[k];
              return (
                <li key={k} title={`${EVIDENCE[k].source}: ${EVIDENCE[k].formula}`}>
                  <div className="flex justify-between gap-3 text-[13px] leading-tight">
                    <span className="text-soft">{EVIDENCE[k].name}</span>
                    <span className="tabular-nums shrink-0">
                      {v ?? 'No data'}
                      {contributions && <span className="text-soft"> adds {contributions[k].toFixed(1)}</span>}
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-r-[4px] bg-ground" aria-hidden="true">
                    <div className="h-full rounded-r-[4px] bg-malachite" style={{ width: `${v ?? 0}%` }} />
                  </div>
                  {ordinary?.[k] !== undefined && <p className="mt-1 text-[13px] leading-snug">Stronger than {ordinary[k]}% of ordinary ground</p>}
                  {explain && <p className="hint mt-1">{EVIDENCE[k].meaning}</p>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Score with the span it covers when the weights are varied. */
export function ScoreRange({ area, cutoff }: { area: FollowUpArea; cutoff: number }) {
  const lo = Math.max(0, Math.floor((cutoff - 8) / 5) * 5);
  const at = (v: number) => `${Math.min(100, Math.max(0, ((v - lo) / (100 - lo)) * 100))}%`;
  return (
    <span className="relative block h-3 w-full" role="img" aria-label={`Score ${area.score}, range ${area.score_low} to ${area.score_high}`}>
      <span className="absolute inset-x-0 top-[5px] h-px bg-line" />
      <span className="absolute top-0 h-3 w-px bg-soft" style={{ left: at(cutoff) }} />
      <span className="absolute top-[4px] h-[3px] bg-malachite/45" style={{ left: at(area.score_low), right: `calc(100% - ${at(area.score_high)})` }} />
      <span className="absolute top-[1.500px] h-[9px] w-[9px] -ml-[4.500px] rounded-full bg-malachite ring-2 ring-sheet" style={{ left: at(area.score) }} />
    </span>
  );
}

const S2 = [['B2', 'Blue', 490], ['B3', 'Green', 560], ['B4', 'Red', 665], ['B8', 'NIR', 842], ['B11', 'SWIR 1', 1610], ['B12', 'SWIR 2', 2190]] as const;

export function Spectrum({ reading }: { reading: PointReading }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = S2.map(([b, name, nm]) => ({ b, name, nm, v: reading.reflectance[b] })).filter((p): p is typeof p & { v: number } => p.v !== null);
  if (pts.length < 2) return <p className="hint">No clear Sentinel-2 view here.</p>;
  const W = 320, H = 150, top = Math.max(0.1, Math.ceil(Math.max(...pts.map((p) => p.v)) * 10) / 10);
  const x = (nm: number) => 34 + ((nm - 400) / 1900) * (W - 44);
  const y = (v: number) => 10 + (1 - v / top) * (H - 38);
  const on = hover === null ? null : pts[hover];
  return (
    <figure>
      <figcaption className="text-[13px] font-semibold mb-1">Surface reflectance, Sentinel-2</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" onMouseLeave={() => setHover(null)} role="img"
        aria-label={pts.map((p) => `${p.name} ${(p.v * 100).toFixed(1)}%`).join(', ')}>
        {[0, top / 2, top].map((v) => (
          <g key={v}><line x1={34} x2={W - 10} y1={y(v)} y2={y(v)} stroke="var(--color-line)" />
            <text x={29} y={y(v) + 3.5} textAnchor="end" fontSize="10.500" fill="var(--color-soft)">{Math.round(v * 100)}%</text></g>
        ))}
        {[500, 1000, 1500, 2000].map((nm) => <text key={nm} x={x(nm)} y={H - 6} textAnchor="middle" fontSize="10.500" fill="var(--color-soft)">{nm} nm</text>)}
        <polyline points={pts.map((p) => `${x(p.nm)},${y(p.v)}`).join(' ')} fill="none" stroke="var(--color-malachite)" strokeWidth="2" />
        {pts.map((p, i) => (
          <g key={p.b} onMouseEnter={() => setHover(i)}>
            <circle cx={x(p.nm)} cy={y(p.v)} r="14" fill="transparent" />
            <circle cx={x(p.nm)} cy={y(p.v)} r={hover === i ? 5.5 : 4} fill="var(--color-malachite)" stroke="#fff" strokeWidth="2" />
          </g>
        ))}
      </svg>
      <p className="hint tabular-nums">{on ? `${on.name} (${on.b}, ${on.nm} nm): ${(on.v * 100).toFixed(1)}%` : 'Point at a marker to read its value.'}</p>
    </figure>
  );
}
