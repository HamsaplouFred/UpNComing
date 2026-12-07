import type { Metadata } from "next";
import Link from "next/link";
import { BoreHead } from "@/components/BoreHead";
import { listProjects, rank } from "@/lib/data";
import shots from "@/public/tiles/manifest.json";

export const metadata: Metadata = { title: "Not found", robots: { index: false } };

const HAS_SHOT = new Set<string>(shots);

/** An empty borehole: nothing logged at this depth, so it points back up to the newest layers. */
export default async function NotFound() {
  const newest = rank(await listProjects()).filter((p) => HAS_SHOT.has(p.slug)).slice(0, 3);
  return (
    <div>
      <BoreHead
        title="Nothing at this depth."
        tunnel
        lede="We don't track that page or project. These are the newest raises at the top of the core."
        readings={[
          ["Layers found", "0"],
          ["Newest shown", "3"],
        ]}
      >
        <Link href="/discover" className="btn no-underline">
          Back to Discover
        </Link>
        <Link href="/" className="go">
          <span>Back to the tunnel</span>
        </Link>
      </BoreHead>
      {/* eslint-disable-next-line @next/next/no-img-element -- static brand SVG */}
      <img src="/brand/dig-peek.svg" alt="" aria-hidden width={112} height={112} className="dig-peek" />
      <ul className="nf-strip">
        {newest.map((p) => (
          <li key={p.slug}>
            <Link href={`/p/${p.slug}`} className="wall-screen no-underline" aria-label={`${p.name}: see the evidence`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- static screenshot in a fixed 16:10 frame */}
              <img src={`/tiles/${p.slug}.jpg`} alt="" width={960} height={600} loading="lazy" />
            </Link>
            <p className="mt-3 font-medium">{p.name}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
