import type { Metadata } from "next";
import { BoreHead } from "@/components/BoreHead";
import { WatchlistView } from "@/components/WatchlistView";
import { recentChanges } from "@/lib/changes";
import { listProjects, rank } from "@/lib/data";

export const metadata: Metadata = {
  title: "Watchlist",
  description: "The projects you starred, and what changed on them.",
  alternates: { canonical: "/watchlist" },
  robots: { index: false },
};
export const revalidate = 2700; // 45 min: data jobs run hourly, and faster refresh drained Neon network transfer

export default async function WatchlistPage() {
  const [rows, changes] = await Promise.all([listProjects(), recentChanges(500)]);
  return (
    <div>
      <BoreHead
        title="Watchlist"
        lede={<>The projects you starred and the values that changed on them, newest first. Signed out, your list stays in this browser. Sign in with a wallet to keep it on every device and get an alerts feed; then we store your wallet address and the projects you watch, nothing else.</>}
      />
      <WatchlistView rows={rank(rows)} changes={changes} nowIso={new Date().toISOString()} />
    </div>
  );
}
