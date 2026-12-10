/** A pre-filled X post with the flag counts and the link: facts only, no call to buy. */
export function shareOnXUrl(p: { name: string; ticker: string | null; slug: string }, red: number, green: number, unknown: number, siteUrl: string): string {
  const ticker = p.ticker ? ` $${p.ticker.replace(/^\$/, "")}` : "";
  const text = `${p.name}${ticker} on UpNComing: ${red} red flag${red === 1 ? "" : "s"}, ${green} green, ${unknown} unknown. Every fact with its source.`;
  // UTM tags so Cloudflare analytics can tell visits from shared posts apart.
  const utm = new URLSearchParams({ utm_source: "x", utm_medium: "social", utm_campaign: "project_share" });
  const params = new URLSearchParams({ text, url: `${siteUrl}/p/${encodeURIComponent(p.slug)}?${utm}` });
  return `https://x.com/intent/post?${params}`;
}
