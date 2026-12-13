import type { Metadata } from "next";
import Link from "next/link";
import { BoreHead } from "@/components/BoreHead";
import { SubscribePanel } from "@/components/SubscribePanel";
import { FREE_PER_DAY } from "@/lib/askLimit";
import { PERIOD_DAYS, PRICE_USDC, RENEW_PERIODS } from "@/lib/subscription";

export const metadata: Metadata = {
  alternates: { canonical: "/subscribe" },
  title: "Unlimited questions",
  description: `Ask about any project as often as you like: ${PRICE_USDC} USDC a week, paid from your Solana wallet.`,
};

export default function SubscribePage() {
  return (
    <div>
      <BoreHead
        title="Unlimited questions"
        readings={[
          ["Free", `${FREE_PER_DAY} a day`],
          ["Subscribed", "unlimited"],
          ["Price", `${PRICE_USDC} USDC`],
          ["Renews", "weekly"],
        ]}
        lede={
          <>
            Every answer from &ldquo;Ask about this project&rdquo; is one paid call to an AI model, so visitors get {FREE_PER_DAY} free
            questions a day, reset at midnight UTC. Subscribe for {PRICE_USDC} USDC a week from your Solana wallet and ask as many as
            you like. It renews every {PERIOD_DAYS} days until you cancel.
          </>
        }
      />

      <section className="stratum" aria-labelledby="pay">
        <div className="stratum-head">
          <h2 id="pay" className="section-title">
            Subscribe
          </h2>
          <p className="stratum-reading">Paid on-chain</p>
          <p className="stratum-note">No card, no email. Cancel any time.</p>
        </div>
        <div className="stratum-body space-y-4">
          <SubscribePanel />
          <ul className="text-sm text-muted list-disc pl-5 space-y-1">
            <li>
              Your wallet signs one transaction: it pays the first week and approves UpNComing to take {PRICE_USDC} USDC each week after,
              for up to {RENEW_PERIODS} weeks. We never hold your keys. You need a little SOL for the network fee; we pay it on renewals.
            </li>
            <li>We check the first payment on-chain before unlocking. Each renewal adds {PERIOD_DAYS} days.</li>
            <li>
              Cancel here any time, or revoke the approval in your wallet. Renewals also stop if your wallet runs out of USDC. Then you go
              back to {FREE_PER_DAY} free questions a day when your paid time runs out.
            </li>
            <li>Payments can&apos;t be refunded on-chain, so check the amount in your wallet before you sign.</li>
            <li>
              Already subscribed? <Link href="/subscription">Manage your subscription</Link> to see your payments.
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
}
