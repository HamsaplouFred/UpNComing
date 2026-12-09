import { NextResponse } from "next/server";
import { base58Encode, fromBase64 } from "@/lib/bytes";
import { confirm, execute, paysOurFees } from "@/lib/jupiter";

export const dynamic = "force-dynamic";

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Send the wallet-signed swap through our RPC (only transactions that pay our fee wallets), or, when the
 * wallet sent it itself, just wait for its signature to confirm. */
export async function POST(request: Request): Promise<NextResponse> {
  const body = (await request.json().catch(() => null)) as { signedTransaction?: unknown; signature?: unknown } | null;
  if (typeof body?.signature === "string") {
    const sig = BASE64.test(body.signature) && body.signature.length <= 100 ? fromBase64(body.signature) : null;
    if (sig?.length !== 64) return NextResponse.json({ error: "Bad swap request" }, { status: 400 });
    try {
      const r = await confirm(base58Encode(sig));
      return NextResponse.json({ ...r, outAmount: null }, { status: r.ok ? 200 : 422 });
    } catch (e) {
      return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "The network didn't answer." }, { status: 502 });
    }
  }
  const tx = typeof body?.signedTransaction === "string" ? body.signedTransaction : "";
  // A Solana transaction is at most 1232 bytes (~1644 base64 chars).
  if (!BASE64.test(tx) || tx.length > 2000) return NextResponse.json({ error: "Bad swap request" }, { status: 400 });
  try {
    if (!paysOurFees(Buffer.from(tx, "base64"))) return NextResponse.json({ error: "Bad swap request" }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "Bad swap request" }, { status: 400 });
  }
  try {
    const r = await execute(tx);
    return NextResponse.json({ ...r, outAmount: null }, { status: r.ok ? 200 : 422 });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "The network didn't answer." }, { status: 502 });
  }
}
