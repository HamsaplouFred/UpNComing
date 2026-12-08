// Cron expression (from wrangler.jsonc) -> the GitHub workflow it starts.
export const JOBS = {
  "7 * * * *": "market.yml",
  "37 */3 * * *": "social.yml",
};

export async function dispatch(workflow, env, fetchImpl = fetch) {
  const res = await fetchImpl(
    `https://api.github.com/repos/${env.REPO}/actions/workflows/${workflow}/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "upncoming-scheduler",
      },
      body: JSON.stringify({ ref: "main" }),
    },
  );
  if (res.status !== 204) {
    // Throwing marks the cron run as failed in the Cloudflare dashboard.
    throw new Error(`dispatch ${workflow} failed: ${res.status} ${await res.text()}`);
  }
}

export default {
  async scheduled(event, env) {
    const workflow = JOBS[event.cron];
    if (!workflow) throw new Error(`no job for cron ${event.cron}`);
    if (!env.GITHUB_TOKEN) throw new Error("GITHUB_TOKEN secret is not set");
    await dispatch(workflow, env);
  },
};
