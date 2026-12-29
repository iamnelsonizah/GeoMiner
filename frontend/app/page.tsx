import Link from 'next/link';
import EvidenceStack from '@/components/EvidenceStack';
import BenchmarkChart from '@/components/BenchmarkChart';
import { mean } from '@/lib/benchmark';
import { ORDINARY } from '@/lib/models';
import { SiteFooter, SiteHeader } from '@/components/SiteChrome';

const USERS = [
  { who: 'Students', does: 'Learn to read the ground from orbit',
    points: ['Five example areas, including one the model gets wrong', 'Plain explanations beside every term and layer', 'Click anywhere to plot the reflectance spectrum'] },
  { who: 'Researchers', does: 'Publish something others can repeat',
    points: ['Every weight, date, mask and stretch limit recorded with the run', '32-bit GeoTIFF of the score and each evidence layer', 'A link that reopens the same area and settings'] },
  { who: 'Exploration teams', does: 'Decide where to send people first',
    points: ['Ranked areas with the evidence that put them there', 'Field checks and notes kept beside each area', 'Printable report, plus GeoJSON, KML, CSV and DXF in metres'] },
];

export default function Home() {
  return (
    <>
      <SiteHeader />
      <main>
        <section className="mx-auto grid max-w-[1240px] gap-x-16 gap-y-6 px-5 pt-12 pb-10 lg:grid-cols-[1.15fr_1fr] lg:items-end lg:pt-16">
          <h1 className="font-display text-[clamp(38px,5.4vw,64px)] font-semibold leading-[1.02] tracking-[-0.02em]">Find the ground worth walking</h1>
          <div>
            <p className="max-w-[52ch] text-[18px] leading-relaxed text-soft">Outline an area, choose a deposit model, and get ranked places to follow up. GeoMiner reads free satellite data and shows the evidence behind each one, or tells you nothing stands out.</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/app" className="btn-primary !min-h-12 !px-5 !text-[16px]">Open workbench</Link>
              <Link href="/app#example=cuprite" className="btn-plain !min-h-12 !px-5 !text-[16px]">Try the Cuprite example</Link>
            </div>
            <p className="mt-3 text-[14px] text-soft">No account needed.</p>
          </div>
        </section>

        <EvidenceStack />

        <section className="mx-auto max-w-[1240px] px-5 py-16 lg:py-24">
          <h2 className="font-display text-[clamp(28px,3.4vw,40px)] font-semibold leading-tight tracking-[-0.01em]">One workbench, three kinds of work</h2>
          <div className="mt-10 grid gap-10 md:grid-cols-3 md:gap-12">
            {USERS.map((u) => (
              <div key={u.who} className="border-t-2 border-ink pt-5">
                <h3 className="text-[15px] font-semibold text-malachite">{u.who}</h3>
                <p className="mt-1 font-display text-[23px] font-medium leading-tight">{u.does}</p>
                <ul className="mt-5 space-y-3 text-[16px] text-soft">{u.points.map((p) => <li key={p}>{p}</li>)}</ul>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-malachite-wash">
          <div className="mx-auto grid max-w-[1240px] gap-12 px-5 py-16 lg:grid-cols-[1fr_1.15fr] lg:gap-20 lg:py-24">
            <div>
              <h2 className="font-display text-[clamp(28px,3.4vw,40px)] font-semibold leading-tight tracking-[-0.01em]">Better than chance, and still wrong sometimes</h2>
              <p className="mt-5 max-w-[56ch] text-[17px] leading-relaxed text-soft">We scored seven known deposits that played no part in setting the weights. On average, the deposit ranked above {mean('held_out', 'v2').toFixed(0)}% of the ground around it. The previous engine managed {mean('held_out', 'v1').toFixed(0)}%, and guessing gives 50%.</p>
              <p className="mt-4 max-w-[56ch] text-[17px] leading-relaxed text-soft">Pascua Lama and Relincho stand out. Veladero, a major gold mine, does not. Seven sites are too few to promise you a success rate.</p>
              <Link href="/methods#benchmark" className="mt-6 inline-block text-[16px] font-medium text-malachite underline underline-offset-4">See how this was measured</Link>
            </div>
            <div className="self-center rounded-lg bg-sheet p-5 sm:p-7">
              <h3 className="mb-4 text-[15px] font-semibold">Share of nearby ground the deposit outranks, %</h3>
              <BenchmarkChart set="held_out" />
            </div>
          </div>
        </section>

        <section className="mx-auto grid max-w-[1240px] gap-8 px-5 py-16 lg:grid-cols-[1fr_1.15fr] lg:gap-20 lg:py-24">
          <h2 className="font-display text-[clamp(28px,3.4vw,40px)] font-semibold leading-tight tracking-[-0.01em]">Know what it cannot see</h2>
          <dl className="space-y-6 text-[17px] leading-relaxed">
            <div><dt className="font-semibold">Anything under cover</dt><dd className="text-soft">Satellites read the top fraction of a millimetre. Soil, gravel, snow and forest hide the rock.</dd></div>
            <div><dt className="font-semibold">Ore itself</dt><dd className="text-soft">It maps alteration and staining that sometimes surround ore. Plenty of altered rock is barren.</dd></div>
            <div><dt className="font-semibold">The difference between a lead and a find</dt><dd className="text-soft">It tells you when nothing stands out. But in our test of the porphyry copper model, {ORDINARY.limits.porphyry_cu_au.false_alarms} of {ORDINARY.limits.porphyry_cu_au.test_places} randomly chosen dry places also had something that did.</dd></div>
            <div><dt className="font-semibold">A probability</dt><dd className="text-soft">Scores compare ground inside one area. A score of 80 here and 80 elsewhere are not the same thing.</dd></div>
          </dl>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
