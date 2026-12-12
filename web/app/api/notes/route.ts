import { NextResponse } from "next/server";
import { currentWallet } from "@/lib/auth";
import { sameOrigin } from "@/lib/origin";
import { getNote, NOTE_MAX, saveNote, validSlug } from "@/lib/research";

export const dynamic = "force-dynamic";
const NO_STORE = { "cache-control": "no-store" };
const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers: NO_STORE });

/** The signed-in wallet's note on one project (?slug=). Nobody signed in: wallet null. */
export async function GET(request: Request): Promise<NextResponse> {
  const slug = validSlug(new URL(request.url).searchParams.get("slug"));
  if (!slug) return fail(400, "Unknown project.");
  const wallet = await currentWallet();
  if (!wallet) return NextResponse.json({ wallet: null, body: null }, { headers: NO_STORE });
  try {
    const note = await getNote(wallet, slug);
    return NextResponse.json({ wallet, body: note?.body ?? "", updatedAt: note?.updatedAt ?? null }, { headers: NO_STORE });
  } catch (error) {
    console.error("notes: read failed", error);
    return fail(503, "Your saved notes are unavailable right now.");
  }
}

/** Save the note. Body: { slug, body }; an empty body deletes it. */
export async function PUT(request: Request): Promise<NextResponse> {
  if (!sameOrigin(request)) return fail(403, "Not allowed.");
  const wallet = await currentWallet();
  if (!wallet) return fail(401, "Sign in to save notes to your account.");
  const body = (await request.json().catch(() => null)) as { slug?: unknown; body?: unknown } | null;
  const slug = validSlug(body?.slug);
  if (!slug || typeof body?.body !== "string") return fail(400, "Bad request.");
  if (body.body.length > NOTE_MAX) return fail(400, `Notes can be up to ${NOTE_MAX} characters.`);
  try {
    await saveNote(wallet, slug, body.body);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    console.error("notes: write failed", error);
    return fail(503, "Couldn't save your note. Try again.");
  }
}
