export function usd(n: number | null | undefined, opts: { compact?: boolean } = {}): string {
  if (n === null || n === undefined) return "Unknown";
  if (opts.compact) {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      notation: "compact",
      maximumFractionDigits: n >= 1e6 ? 1 : 0,
    }).format(n);
  }
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
}

// A raise amount as a fact: launchpads report $0 for raises that took no money, which is not the same as unknown.
export function raised(n: number | null | undefined): string {
  if (n === null || n === undefined) return "Unknown";
  if (n === 0) return "Nothing raised";
  if (n < 1) return "Under $1";
  return usd(n, { compact: true });
}

export function count(n: number | null | undefined): string {
  if (n === null || n === undefined) return "Unknown";
  return new Intl.NumberFormat("en-US").format(n);
}

export function date(iso: string | null | undefined): string {
  if (!iso) return "Unknown";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return "Unknown";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** "3 hours ago", relative to `now` (server render time). */
export function ago(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "never";
  const secs = Math.round((now.getTime() - new Date(iso).getTime()) / 1000);
  if (secs < 60) return "just now";
  const units: [number, string][] = [
    [60 * 60 * 24 * 365, "year"],
    [60 * 60 * 24 * 30, "month"],
    [60 * 60 * 24, "day"],
    [60 * 60, "hour"],
    [60, "minute"],
  ];
  for (const [size, name] of units) {
    if (secs >= size) {
      const v = Math.floor(secs / size);
      return `${v} ${name}${v === 1 ? "" : "s"} ago`;
    }
  }
  return "just now";
}

export function host(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function shortAddress(a: string | null | undefined): string {
  if (!a) return "Unknown";
  return a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

export const LAUNCHPAD_NAMES: Record<string, string> = { metadao: "MetaDAO", star: "Star" };

/** True when `iso` is at most `days` before `nowIso` (and not in the future). A missing date is never fresh. */
export function isFresh(iso: string | null | undefined, nowIso: string, days: number): boolean {
  if (!iso) return false;
  const age = Date.parse(nowIso) - Date.parse(iso);
  return age >= 0 && age <= days * 86_400_000;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Sep 2026". A fixed list, not toLocaleDateString: Node and browsers disagree ("Sep" vs "Sept"), which breaks hydration. */
export function monthYear(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
