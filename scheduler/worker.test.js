import { expect, test } from "bun:test";
import worker, { JOBS } from "./worker.js";

test("every cron in wrangler.jsonc starts a workflow that exists", async () => {
  const cfg = await Bun.file(new URL("wrangler.jsonc", import.meta.url)).text();
  const crons = JSON.parse(cfg.replace(/^\s*\/\/.*$/gm, "")).triggers.crons;
  expect(Object.keys(JOBS).sort()).toEqual([...crons].sort());
  for (const wf of Object.values(JOBS)) {
    expect(await Bun.file(new URL(`../.github/workflows/${wf}`, import.meta.url)).exists()).toBe(true);
  }
});

test("scheduled posts a dispatch for the cron's workflow and fails loudly on error", async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return new Response(null, { status: calls.length === 1 ? 204 : 403 });
  };
  const env = { REPO: "o/r", GITHUB_TOKEN: "t" };
  await worker.scheduled({ cron: "7 * * * *" }, env);
  expect(calls[0]).toEqual([
    "https://api.github.com/repos/o/r/actions/workflows/market.yml/dispatches",
    { ref: "main" },
  ]);
  await expect(worker.scheduled({ cron: "37 */3 * * *" }, env)).rejects.toThrow("403");
});
