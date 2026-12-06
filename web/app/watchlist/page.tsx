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
        lede={<>The projects you starred and the values that changed on them, newest first. Your list is kept in this browser only; we store nothing about you.</>}
      />
      <WatchlistView rows={rank(rows)} changes={changes} nowIso={new Date().toISOString()} />
    </div>
  );
}
