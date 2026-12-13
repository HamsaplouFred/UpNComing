import type { Metadata } from "next";
import Link from "next/link";
import { BoreHead } from "@/components/BoreHead";
import { SubscribePanel } from "@/components/SubscribePanel";
import { SubscriptionHistory } from "@/components/SubscriptionHistory";
import { PERIOD_DAYS, PRICE_USDC } from "@/lib/subscription";

export const metadata: Metadata = { title: "Manage subscription", robots: { index: false, follow: false } };

/** The signed-in wallet's subscription: how long it lasts, cancelling, and every payment. */
export default function SubscriptionPage() {
  return (
    <div>
      <BoreHead
        title="Manage subscription"
        readings={[
          ["Price", `${PRICE_USDC} USDC`],
          ["Renews every", `${PERIOD_DAYS} days`],
          ["Paid from", "your wallet"],
        ]}
        lede={
          <>
            See how long your unlimited questions last, stop renewing, and check every payment on-chain.{" "}
            <Link href="/subscribe">How the subscription works</Link>.
          </>
        }
      />

      <section className="stratum" aria-labelledby="status">
        <div className="stratum-head">
          <h2 id="status" className="section-title">
            Status
          </h2>
          <p className="stratum-reading">read on-chain</p>
          <p className="stratum-note">Cancelling stops renewals; you keep the time you paid for.</p>
        </div>
        <div className="stratum-body">
          <SubscribePanel />
        </div>
      </section>

      <section className="stratum" aria-labelledby="payments">
        <div className="stratum-head">
          <h2 id="payments" className="section-title">
            Payments
          </h2>
          <p className="stratum-reading">newest first</p>
          <p className="stratum-note">Payments can&apos;t be refunded on-chain.</p>
        </div>
        <div className="stratum-body max-w-3xl">
          <SubscriptionHistory />
        </div>
      </section>
    </div>
  );
}
