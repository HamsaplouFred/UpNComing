/** A pre-filled X post with the flag counts and the link: facts only, no call to buy. */
export function shareOnXUrl(p: { name: string; ticker: string | null; slug: string }, red: number, green: number, unknown: number, siteUrl: string): string {
  const ticker = p.ticker ? ` $${p.ticker.replace(/^\$/, "")}` : "";
  const text = `${p.name}${ticker} on UpNComing: ${red} red flag${red === 1 ? "" : "s"}, ${green} green, ${unknown} unknown. Every fact with its source.`;
  const params = new URLSearchParams({ text, url: `${siteUrl}/p/${encodeURIComponent(p.slug)}` });
  return `https://x.com/intent/post?${params}`;
}
