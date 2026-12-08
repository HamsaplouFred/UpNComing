import { NextResponse } from "next/server";
import { insertCorrection } from "@/lib/db";

// shortcut: suggestions share the corrections inbox (project_id null, message tagged [suggestion]); give them a table if editors need to sort them apart.
export async function POST(request: Request): Promise<NextResponse> {
  const back = (hash: string) => NextResponse.redirect(new URL(`/discover#${hash}`, request.url), 303);
  const form = await request.formData();
  if (String(form.get("website") ?? "")) return back("suggest-sent"); // spam trap: pretend success
  const name = String(form.get("name") ?? "").trim().slice(0, 120);
  const link = String(form.get("link") ?? "").trim().slice(0, 300);
  const note = String(form.get("note") ?? "").trim().slice(0, 1000);
  const contact = String(form.get("contact") ?? "").trim().slice(0, 200);
  if (name.length < 2 || (link && !/^https:\/\/[^\s]+\.[^\s]+$/i.test(link))) return back("suggest-error");
  try {
    await insertCorrection(null, contact || "anonymous", ["[suggestion]", name, link, note].filter(Boolean).join("\n"));
  } catch (error) {
    console.error("suggest: insert failed", error);
    return back("suggest-error");
  }
  return back("suggest-sent");
}
