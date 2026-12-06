import { NextResponse } from "next/server";
import { execute } from "@/lib/jupiter";

export const dynamic = "force-dynamic";

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Hand the wallet-signed transaction to Jupiter to land. Jupiter checks it matches the order. */
export async function POST(request: Request): Promise<NextResponse> {
  const body = (await request.json().catch(() => null)) as { signedTransaction?: unknown; requestId?: unknown } | null;
  const tx = typeof body?.signedTransaction === "string" ? body.signedTransaction : "";
  const requestId = typeof body?.requestId === "string" ? body.requestId : "";
  // A Solana transaction is at most 1232 bytes (~1644 base64 chars).
  if (!BASE64.test(tx) || tx.length > 2000 || !requestId || requestId.length > 200) {
    return NextResponse.json({ error: "Bad swap request" }, { status: 400 });
  }
  try {
    const r = await execute(tx, requestId);
    const ok = r.status === "Success";
    return NextResponse.json(
      { ok, signature: r.signature ?? null, outAmount: r.outputAmountResult ?? null, error: ok ? null : (r.error ?? "The swap failed.") },
      { status: ok ? 200 : 422 },
    );
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Jupiter didn't answer." }, { status: 502 });
  }
}
