import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentWallet } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "My holdings", robots: { index: false, follow: false } };

/** My holdings: the signed-in wallet's own page, or the wallet page to sign in from. */
export default async function MePage() {
  const wallet = await currentWallet();
  redirect(wallet ? `/wallet/${wallet}` : "/wallet");
}
