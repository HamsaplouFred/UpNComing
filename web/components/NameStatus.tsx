/**
 * How much of a team member's identity is public. Pseudonymous: the project files them under a
 * handle, or only a handle was ever published, so they are staying anonymous. First name only: a
 * plain fact about what was published, not a guess about intent.
 */
export function NameStatus({ name, anonymous }: { name: string; anonymous: boolean | null }) {
  if (anonymous)
    return (
      <span className="ml-2 whitespace-nowrap rounded border border-border px-1 text-xs text-muted" title={`"${name}" is a pseudonym. No real name is published; they are staying anonymous.`}>
        Pseudonym · staying anonymous
      </span>
    );
  if (!/\s/.test(name.trim()))
    return <span className="ml-2 whitespace-nowrap rounded border border-border px-1 text-xs text-muted">Only a first name published</span>;
  return null;
}
