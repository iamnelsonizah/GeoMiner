import type { Metadata } from 'next';
import Link from 'next/link';
import BenchmarkChart from '@/components/BenchmarkChart';
import benchmark, { mean } from '@/lib/benchmark';
import { SiteFooter, SiteHeader } from '@/components/SiteChrome';
import { EVIDENCE, GROUPS, MODELS, ORDINARY } from '@/lib/models';
import { DATA_CREDITS } from '@/lib/exports';
import { CONTEXT_CREDITS } from '@/lib/context';

export const metadata: Metadata = { title: 'Methods and accuracy | GeoMiner', description: 'How GeoMiner turns satellite data into ranked areas, how it was tested, and where it fails.' };

const H2 = 'font-display text-[30px] font-semibold leading-tight tracking-[-0.01em]';
const STEPS = [
  ['Collect clear images', 'Sentinel-2 scenes under 40% cloud are masked pixel by pixel with Cloud Score+, then reduced to a median for your dates. ASTER scenes come from 2000 to 2008, before its shortwave infrared sensor failed. The rock has not changed since, but land use may have.'],
  ['Remove ground that cannot answer', 'Vegetation (NDVI of 0.30 or more), water, buildings and cropland are masked. Mapped mines do not influence the scale, and areas overlapping one by 20% or more are listed separately.'],
  ['Measure each line of evidence', 'Band ratios isolate the wavelengths where mineral groups absorb. ASTER readings are calibrated scene by scene first. Lineaments are straight, continuous breaks found on shaded relief at 60 m.'],
  ['Put layers on one scale', 'Each layer runs from 0 at its 2nd percentile to 1 at its 98th, measured over your area plus a 5 km margin. This is why scores cannot be compared between areas.'],
  ['Combine and outline', 'Layers are added using the model’s weights. The top 5% of scored ground is outlined, unless you choose another share, and small patches are dropped.'],
  ['Compare with ordinary ground', `The strongest 5% of a dull area is still dull. So each outlined area’s raw readings are compared with ${ORDINARY.places} randomly chosen dry, hilly places around the world. Rare readings count for more, so one exceptional mineral is not averaged away. An area must beat the model’s limit and cover at least 25 ha. If none does, the result is “Nothing stands out here”.`],
  ['Test the ranking', 'Each area is scored again 400 times with every weight moved by up to 30%. The range shows how much depends on the weights. It does not include measurement error.'],
];

export default function Methods() {
  const used = Object.keys(MODELS);
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-[1080px] px-5 py-14">
        <h1 className="font-display text-[clamp(36px,5vw,52px)] font-semibold leading-[1.05] tracking-[-0.02em]">Methods and accuracy</h1>
        <p className="mt-5 max-w-[66ch] text-[18px] leading-relaxed text-soft">GeoMiner is an expert-weighted screening model. It is not machine learning, and it has not been validated well enough to quote a success rate. This page sets out what it does and what we have measured.</p>

        <section className="mt-16">
          <h2 className={H2}>From images to ranked areas</h2>
          <ol className="mt-6 grid gap-x-14 gap-y-8 md:grid-cols-2">
            {STEPS.map(([t, d]) => <li key={t}><h3 className="text-[17px] font-semibold">{t}</h3><p className="mt-1 text-[16px] leading-relaxed text-soft">{d}</p></li>)}
          </ol>
        </section>

        <section id="benchmark" className="mt-20">
          <h2 className={H2}>How it does on known deposits</h2>
          <div className="mt-4 max-w-[70ch] space-y-3 text-[16px] leading-relaxed text-soft">
            <p>For each deposit we compared the mean score within 1.5 km against every other spot in a window of about 20 by 20 km. The figure is the share of ground that scores lower. Guessing gives 50.</p>
            <p>The first group helped us choose the weights, so doing well there proves little. The second was picked before scoring and never used for tuning. It is the only fair test here.</p>
          </div>
          <div className="mt-8 grid gap-12 lg:grid-cols-2">
            <div><h3 className="mb-4 text-[16px] font-semibold">Held out: mean {mean('held_out', 'v2').toFixed(1)}, was {mean('held_out', 'v1').toFixed(1)}</h3><BenchmarkChart set="held_out" /></div>
            <div><h3 className="mb-4 text-[16px] font-semibold">Used for tuning: mean {mean('development', 'v2').toFixed(1)}, was {mean('development', 'v1').toFixed(1)}</h3><BenchmarkChart set="development" /></div>
          </div>
          <ul className="mt-8 max-w-[70ch] list-disc space-y-2 pl-5 text-[16px] leading-relaxed text-soft">
            <li>{benchmark.note}</li>
            <li>Every site is dry and well exposed. Expect worse in wet, forested or covered terrain.</li>
            <li>Veladero and El Indio have been mined, which changes the surface being measured.</li>
            <li>Reko Diq got worse with the current engine. El Morro is close to chance with both.</li>
            <li>Published deposit coordinates can be off by a kilometre or more. Those for Los Azules, Cuprite and Goldfield are approximate.</li>
          </ul>
        </section>

        <section id="false-alarms" className="mt-20">
          <h2 className={H2}>How often it raises a false alarm</h2>
          <div className="mt-4 max-w-[70ch] space-y-3 text-[16px] leading-relaxed text-soft">
            <p>We set each limit so that something stands out in about one in five of the {ORDINARY.places} reference places. We then ran different random places that were kept back, and counted how often something still stood out. It came out nearer one in three, so treat an area that stands out as a lead to check, not a find.</p>
            <p>These places were chosen at random, not proven barren, so a few alarms may be real alteration. They are all dry and hilly. The check says little about wet, flat or deeply weathered country.</p>
          </div>
          <div className="mt-6 overflow-x-auto">
            <table className="w-full min-w-[620px] max-w-[860px] text-[15px]">
              <thead><tr className="border-b-2 border-ink text-left align-bottom"><th className="py-2 pr-4">Model</th><th className="py-2 pl-3 text-right">Must beat</th><th className="py-2 pl-3 text-right">Random places flagged</th><th className="py-2 pl-3 text-right">Known deposit areas flagged</th></tr></thead>
              <tbody>{used.map((k) => {
                const l = ORDINARY.limits[k];
                const d = ORDINARY.deposits.filter((x) => x.model === k);
                return <tr key={k} className="border-b border-line"><th scope="row" className="py-2.5 pr-4 text-left font-medium">{MODELS[k].name}</th><td className="py-2.5 pl-3 text-right tabular-nums">{l.index}%</td><td className="py-2.5 pl-3 text-right tabular-nums">{l.false_alarms} of {l.test_places}</td><td className="py-2.5 pl-3 text-right tabular-nums">{d.length ? `${d.filter((x) => x.stands_out).length} of ${d.length}` : <span className="text-copper">Not tested</span>}</td></tr>;
              })}</tbody>
            </table>
          </div>
          <p className="mt-4 max-w-[70ch] text-[15px] leading-relaxed text-soft">A deposit counts as flagged when anything in its window of about 20 by 20 km stands out, which may not be the deposit itself. Taca Taca and Reko Diq were not flagged. The limits were set with 5% of ground flagged in areas of about 390 km².</p>
        </section>

        <section className="mt-20">
          <h2 className={H2}>Evidence layers and weights</h2>
          <p className="mt-3 max-w-[70ch] text-[16px] leading-relaxed text-soft">Weights are a judgement, informed by the tuning sites for porphyry and epithermal deposits only. You can change them in the workbench. If ASTER covers less than 85% of the usable ground, its share moves to the Sentinel-2 hydroxyl ratio and the run says so.</p>
          <div className="mt-6 overflow-x-auto">
            <table className="w-full min-w-[860px] text-[14px]">
              <thead><tr className="border-b-2 border-ink text-left align-bottom"><th className="py-2 pr-4">Layer</th><th className="py-2 pr-4">Source and formula</th>{used.map((k) => <th key={k} className="w-[92px] py-2 pl-3 text-right font-semibold leading-tight">{MODELS[k].name}</th>)}</tr></thead>
              <tbody>
                {Object.entries(EVIDENCE).map(([k, e]) => (
                  <tr key={k} className="border-b border-line align-top">
                    <th scope="row" className="py-3 pr-4 text-left font-medium">{e.name}<span className="hint block max-w-[38ch] font-normal">{GROUPS[e.group]}. {e.meaning}</span></th>
                    <td className="py-3 pr-4 text-soft">{e.source}<br />{e.formula}</td>
                    {used.map((m) => <td key={m} className="py-3 pl-3 text-right tabular-nums">{MODELS[m].weights[k] ? `${Math.round(MODELS[m].weights[k] * 100)}%` : <span className="text-[#93a09b]">0</span>}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-20 grid gap-x-14 gap-y-8 md:grid-cols-2">
          <div><h2 className={H2}>What each model can miss</h2><dl className="mt-5 space-y-4 text-[16px] leading-relaxed">{used.map((k) => <div key={k}><dt className="font-semibold">{MODELS[k].name}{MODELS[k].experimental && <span className="font-normal text-copper"> (experimental)</span>}</dt><dd className="text-soft">{MODELS[k].limits}{MODELS[k].experimental && ' Never tested on known deposits.'}</dd></div>)}</dl></div>
          <div><h2 className={H2}>Reading the tiers</h2>
            <dl className="mt-5 space-y-4 text-[16px] leading-relaxed">
              <div><dt className="font-semibold">Tier 1</dt><dd className="text-soft">It stands out, alteration and iron oxides each beat 80% of ordinary ground, and it stays above the cut-off in at least 80% of the weight trials. Experimental models cannot reach this tier.</dd></div>
              <div><dt className="font-semibold">Tier 2</dt><dd className="text-soft">It stands out from ordinary ground, without the rest.</dd></div>
              <div><dt className="font-semibold">Tier 3</dt><dd className="text-soft">Shown as ordinary ground. It is the strongest here, but no stronger than dry ground elsewhere.</dd></div>
            </dl></div>
        </section>

        <section className="mt-20 max-w-[75ch]">
          <h2 className={H2}>Data and citation</h2>
          <ul className="mt-5 space-y-2 text-[15px] leading-relaxed text-soft">{DATA_CREDITS.map((d) => <li key={d}>{d}</li>)}</ul>
          <h3 className="mt-8 text-[17px] font-semibold">Shown for context, not scored</h3>
          <ul className="mt-3 space-y-2 text-[15px] leading-relaxed text-soft">{CONTEXT_CREDITS.map((d) => <li key={d}>{d}</li>)}</ul>
          <p className="mt-3 text-[15px] leading-relaxed text-soft">Geological maps range from detailed local surveys to world overviews. MRDS is strongest in the United States, has had no systematic updates since 2011, and misses many deposits, so an empty map is not evidence of barren ground. Using these layers, or opening a ranked area, sends its location to Macrostrat or the map service that hosts the USGS data.</p>
          <p className="mt-6 text-[16px] leading-relaxed">When you publish a result, cite the data sources above and include the run record from the download menu. It holds every setting needed to repeat the analysis.</p>
          <Link href="/app" className="btn-primary mt-8">Open workbench</Link>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
