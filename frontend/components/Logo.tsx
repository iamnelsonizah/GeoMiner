import Link from 'next/link';

/** Contour rings closing on a point: ground narrowed to a place worth visiting. */
export default function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2.5 shrink-0 rounded-sm" aria-label="GeoMiner home">
      <svg viewBox="0 0 32 32" className="h-7 w-7" fill="none" aria-hidden="true">
        <path d="M4 17C3 9 9 3 17 3.500c8 .5 12 6 11.500 13.500C28 25 22 29 15 28.500 8 28 5 24 4 17Z" stroke="#0b6b53" strokeWidth="2.2" />
        <path d="M10 17c-.5-5 3-8 7.500-7.500 4.500.5 6.500 3.500 6 7.500-.5 4.500-3.500 6.500-7 6-4-.500-6-2.500-6.500-6Z" stroke="#0b6b53" strokeWidth="2.2" />
        <circle cx="17.500" cy="16.500" r="2.600" fill="#a8431f" />
      </svg>
      <span className="font-display text-[20px] font-semibold tracking-[-0.01em]">GeoMiner</span>
    </Link>
  );
}
