/** Ask for a project we don't track yet. Posts to /api/suggest; the answer shows through #suggest-sent / #suggest-error. */
export function SuggestProject() {
  return (
    <section id="suggest" className="suggest" aria-labelledby="suggest-h">
      <div className="suggest-copy">
        <h2 id="suggest-h" className="section-title">
          Suggest a project
        </h2>
        <p className="text-muted">
          A Solana startup token we should dig into? Send its name and a link. Every suggestion is read by a person; nothing is
          added until we&apos;ve checked it.
        </p>
        <p id="suggest-sent" className="suggest-note" role="status">
          Thanks, it&apos;s in the queue.
        </p>
        <p id="suggest-error" className="suggest-note suggest-note-error" role="alert">
          We need the project&apos;s name, and any link has to start with https://.
        </p>
      </div>
      <form className="suggest-form" method="post" action="/api/suggest">
        <label>
          <span>Project name</span>
          <input name="name" required minLength={2} maxLength={120} className="suggest-field" autoComplete="off" />
        </label>
        <label>
          <span>Website, X or launchpad link (optional)</span>
          <input name="link" type="url" maxLength={300} placeholder="https://" className="suggest-field" autoComplete="off" />
        </label>
        <label>
          <span>Why it&apos;s worth a look (optional)</span>
          <textarea name="note" maxLength={1000} rows={3} className="suggest-field" />
        </label>
        <label>
          <span>Your X handle or email, if you want a reply (optional)</span>
          <input name="contact" maxLength={200} className="suggest-field" autoComplete="off" />
        </label>
        {/* Spam trap: people never see or fill this. */}
        <input name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
        <button type="submit" className="btn self-start">
          Send suggestion
        </button>
      </form>
    </section>
  );
}
