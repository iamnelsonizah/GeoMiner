'use client';

import { useState } from 'react';
import benchmark from '@/lib/benchmark';

type Site = (typeof benchmark.sites)[number];

export default function BenchmarkChart({ set }: { set: 'held_out' | 'development' }) {
  const [hover, setHover] = useState<string | null>(null);
  const rows: Site[] = benchmark.sites.filter((s) => s.set === set).sort((a, b) => b.v2 - a.v2);
  return (
    <figure>
      <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-soft" aria-hidden="true">
        <span className="flex items-center gap-2"><i className="h-3 w-3 rounded-full bg-malachite" /> Current engine</span>
        <span className="flex items-center gap-2"><i className="h-3 w-3 rounded-full border-2 border-[#7d8b86] bg-sheet" /> Previous engine</span>
      </div>
      <table className="w-full text-[14px]">
        <thead className="sr-only"><tr><th>Deposit</th><th>Position of both engines, 0 to 100</th><th>Current engine percentile</th></tr></thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.name} onMouseEnter={() => setHover(s.name)} onMouseLeave={() => setHover(null)} className="hover:bg-ground">
              <th scope="row" className="w-[34%] py-1.5 pr-3 text-left font-normal sm:w-[26%]">{s.name}</th>
              <td className="py-1.5">
                <span className="relative block h-5">
                  <span className="absolute inset-x-0 top-1/2 h-px bg-line" />
                  <span className="absolute -top-1.5 -bottom-1.5 left-1/2 w-px bg-[#7d8b86]" />
                  <span className="absolute top-1/2 h-[2px] -translate-y-1/2 bg-[#b9c4bf]" style={{ left: `${Math.min(s.v1, s.v2)}%`, width: `${Math.abs(s.v1 - s.v2)}%` }} />
                  <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#7d8b86] bg-sheet" style={{ left: `${s.v1}%` }} />
                  <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-malachite ring-2 ring-sheet" style={{ left: `${s.v2}%` }} />
                </span>
              </td>
              <td className="w-[92px] py-1.5 pl-4 text-right tabular-nums">{hover === s.name ? <span className="text-soft">{s.v1.toFixed(0)} → </span> : null}{s.v2.toFixed(0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1 flex text-[13px] text-soft" aria-hidden="true"><span className="w-[34%] sm:w-[26%]" /><span className="flex flex-1 justify-between"><span>0</span><span>50 = chance</span><span>100</span></span><span className="w-[92px]" /></div>
    </figure>
  );
}
