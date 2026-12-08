import type { Metadata } from "next";
import { BoreHead } from "@/components/BoreHead";
import { SignedInBag } from "@/components/SignedInBag";
import { WalletForm } from "@/components/WalletForm";
import { projectsByMint } from "@/lib/data";

export const metadata: Metadata = {
  title: "Check my bag",
  description: "Paste any Solana wallet address to see the evidence for every tracked startup token it holds. Read-only; nothing is stored.",
  alternates: { canonical: "/wallet" },
};
export const revalidate = 2700; // 45 min: data jobs run hourly, and faster refresh drained Neon network transfer

export default async function WalletPage() {
  const tokens = (await projectsByMint()).size;
  return (
    <div>
      <SignedInBag />
      <BoreHead
        title="Check my bag"
        lede="Paste any Solana wallet address. We match what it holds against every startup token we track and show the evidence for each one."
        readings={[
          ["Tokens matched against", String(tokens)],
          ["Connect or sign", "not to check"],
          ["Address stored", "no"],
        ]}
      />
      <div className="stratum">
        <div className="stratum-head">
          <h2 className="section-title">Address</h2>
          <p className="stratum-reading">read-only lookup</p>
        </div>
        <div className="stratum-body max-w-3xl">
          <WalletForm />
          <p className="mt-3 text-sm text-muted">
            Or sign in with your wallet (top of the page) to see your own holdings with their values, and any people&apos;s fund
            rewards you&apos;ve received.
          </p>
        </div>
      </div>
      <div className="stratum">
        <div className="stratum-head">
          <h2 className="section-title">What you get</h2>
          <p className="stratum-reading">per token held</p>
        </div>
        <ul className="stratum-body max-w-3xl divide-y divide-border">
          <li className="py-3">The project behind the token, with its raise date and launchpad.</li>
          <li className="py-3">Its flags counted red, green and unknown, never mixed together.</li>
          <li className="py-3">How much evidence we found in each area, with a dashed bar where we have not checked.</li>
          <li className="py-3">A link to the full evidence page, every fact with its source.</li>
        </ul>
      </div>
    </div>
  );
}
