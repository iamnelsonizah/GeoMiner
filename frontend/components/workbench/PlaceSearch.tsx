'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';

type Bounds = [number, number, number, number];
interface Hit { name: string; bounds: Bounds }

const around = (lat: number, lon: number): Bounds => [lon - 0.12, lat - 0.09, lon + 0.12, lat + 0.09];

function asCoordinates(q: string): Hit | null {
  const m = q.trim().match(/^(-?\d{1,3}(?:\.\d+)?)[,\s]+(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const [lat, lon] = [Number(m[1]), Number(m[2])];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { name: `${lat}, ${lon}`, bounds: around(lat, lon) } : null;
}

/** Searches on submit only, as OpenStreetMap's usage policy asks. */
export default function PlaceSearch({ onGo }: { onGo: (b: Bounds) => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [message, setMessage] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(''); setHits(null);
    const direct = asCoordinates(q);
    if (direct) return onGo(direct.bounds);
    if (q.trim().length < 2) return;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`);
      if (!r.ok) throw new Error();
      const found = ((await r.json()) as { display_name: string; lat: string; lon: string }[]).map((d) => ({ name: d.display_name, bounds: around(+d.lat, +d.lon) }));
      if (found.length) setHits(found); else setMessage('No place found. Try coordinates, such as -28.52, -70.32.');
    } catch { setMessage('Place search is unavailable. Enter coordinates instead.'); }
  };
  return (
    <form onSubmit={submit} className="relative" role="search">
      <Search size={16} className="pointer-events-none absolute left-3 top-3 text-soft" aria-hidden />
      <input value={q} onChange={(e) => { setQ(e.target.value); setHits(null); setMessage(''); }} aria-label="Find a place or latitude, longitude"
        placeholder="Place, or latitude, longitude" className="field !pl-9 shadow-sm" />
      {(hits || message) && (
        <ul className="absolute inset-x-0 top-full mt-1 rounded-md border border-line bg-sheet py-1 shadow-lg">
          {message && <li className="hint px-3 py-2">{message}</li>}
          {hits?.map((h) => <li key={h.name}><button type="button" className="w-full px-3 py-2 text-left text-[13px] leading-snug hover:bg-ground" onClick={() => { setHits(null); onGo(h.bounds); }}>{h.name}</button></li>)}
        </ul>
      )}
    </form>
  );
}
