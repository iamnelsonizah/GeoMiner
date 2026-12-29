import Link from 'next/link';
import Logo from './Logo';

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-sheet">
      <div className="mx-auto flex h-16 max-w-[1240px] items-center gap-6 px-5">
        <Logo />
        <nav className="ml-auto flex items-center gap-5 text-[15px]" aria-label="Main">
          <Link href="/methods" className="hover:text-malachite">Methods</Link>
          <Link href="/app" className="btn-primary whitespace-nowrap"><span className="hidden sm:inline">Open workbench</span><span className="sm:hidden">Workbench</span></Link>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="bg-ink text-white">
      <div className="mx-auto max-w-[1240px] px-5 py-10 text-[14px] leading-relaxed text-[#c3cfca]">
        <p className="max-w-[80ch]">GeoMiner ranks surface indicators for follow-up. It does not detect ore, estimate resources or recommend drilling.</p>
        <p className="mt-3 max-w-[80ch]">Contains modified Copernicus Sentinel data. ASTER data from NASA/METI/AIST/Japan Space Systems and the U.S./Japan ASTER Science Team. Processed in Google Earth Engine.</p>
        <nav className="mt-5 flex gap-5 text-white" aria-label="Footer"><Link href="/app" className="hover:underline">Workbench</Link><Link href="/methods" className="hover:underline">Methods</Link></nav>
      </div>
    </footer>
  );
}
