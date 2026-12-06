import { NextResponse } from "next/server";
import { projectsByMint } from "@/lib/data";
import { MAX_SOL, MIN_SOL } from "@/lib/fees";
import { order } from "@/lib/jupiter";
import { isSolanaAddress, tokenDecimals } from "@/lib/solana";

export const dynamic = "force-dynamic";

/** Build a SOL → token swap for a covered token with a pool, for the taker's wallet to sign. */
export async function GET(request: Request): Promise<NextResponse> {
  const q = new URL(request.url).searchParams;
  const mint = q.get("mint") ?? "";
  const taker = q.get("taker") ?? "";
  const lamports = Number(q.get("lamports"));
  if (!isSolanaAddress(taker)) return NextResponse.json({ error: "Not a Solana wallet" }, { status: 400 });
  if (!Number.isInteger(lamports) || lamports < MIN_SOL * 1e9 || lamports > MAX_SOL * 1e9) {
    return NextResponse.json({ error: `Enter between ${MIN_SOL} and ${MAX_SOL} SOL.` }, { status: 400 });
  }
  // Only tokens we cover and that trade: the same rule that shows the Buy panel on the project page.
  const project = isSolanaAddress(mint) ? (await projectsByMint()).get(mint) : undefined;
  if (!project || project.noPool) return NextResponse.json({ error: "This token can't be bought here." }, { status: 400 });
  try {
    const [o, decimals] = await Promise.all([order({ mint, lamports, taker }), tokenDecimals(mint)]);
    return NextResponse.json({ ...o, outDecimals: decimals }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Jupiter didn't answer." }, { status: 502 });
  }
}
