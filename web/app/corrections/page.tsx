import type { Metadata } from "next";
import { projectOptions } from "@/lib/data";

export const metadata: Metadata = {
  alternates: { canonical: "/corrections" },
  title: "Corrections",
  description: "Ask UpNComing to correct or remove information about a project or a person.",
};

export const revalidate = 2700; // 45 min: data jobs run hourly, and faster refresh drained Neon network transfer

export default async function CorrectionsPage(props: PageProps<"/corrections">) {
  const sp = await props.searchParams;
  const sent = sp.sent === "1";
  const failed = sp.error === "1";
  const options = await projectOptions();
  return (
    <div className="read-page">
      <h1 className="page-title">Corrections and removals</h1>
      <p>
        If something on UpNComing is wrong, out of date, or about you and you want it removed, tell us here. Founders can ask us to
        remove personal information at any time. We reply to every request.
      </p>
      {sent && (
        <p role="status" className="rounded-md border border-green px-3 py-2 text-sm">
          Thanks, we&apos;ve received your request and will reply to the contact you gave.
        </p>
      )}
      {failed && (
        <p role="alert" className="rounded-md border border-red px-3 py-2 text-sm text-red">
          Please give a way to reach you and a message of at least 10 characters.
        </p>
      )}
      <form action="/api/corrections" method="post" className="space-y-3">
        <label className="flex flex-col gap-1 text-sm">
          <span>Project (optional)</span>
          <select name="project" className="field" defaultValue="">
            <option value="">Not about a specific project</option>
            {options.map((o) => (
              <option key={o.slug} value={o.slug}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span>How can we reach you? (email or X handle)</span>
          <input name="contact" required maxLength={200} autoComplete="email" className="field" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span>What should we correct or remove?</span>
          <textarea name="message" required minLength={10} maxLength={2000} rows={5} className="field" />
        </label>
        {/* Spam trap: hidden from people, filled in by bots. */}
        <div aria-hidden="true" className="hidden">
          <label>
            Leave this empty <input name="website" tabIndex={-1} autoComplete="off" />
          </label>
        </div>
        <button type="submit" className="btn">
          Send request
        </button>
        <p className="text-xs text-muted">We store your contact details only to reply to this request.</p>
      </form>
    </div>
  );
}
