/**
 * The fee-sweep Worker: every 5 minutes, pays the fee wallet's wSOL fees 60% to our personal wallet and 40% to the
 * people's fund (lib/sweep.ts), and renews Ask subscriptions that are due (lib/renew.ts). Config: wrangler.sweep.jsonc.
 * Deploy: bun run deploy:sweep. Secrets (bunx wrangler secret put NAME -c wrangler.sweep.jsonc): FEE_WALLET_KEY,
 * HELIUS_API_KEY (required: the public Solana RPC refuses Workers with HTTP 403) and DATABASE_URL (Neon, for renewals).
 */
import { runRenewals } from "../lib/renew";
import { runSweep } from "../lib/sweep";

type Env = { FEE_WALLET_KEY?: string };

const worker = {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    if (!env.FEE_WALLET_KEY) {
      console.log("FEE_WALLET_KEY not set: skipping the fee sweep");
      return;
    }
    // Throwing marks the run as failed in the Cloudflare dashboard; the next run retries 5 minutes later. Each job
    // runs even if the other fails.
    const [sweep, renew] = await Promise.allSettled([runSweep(env.FEE_WALLET_KEY), runRenewals(env.FEE_WALLET_KEY)]);
    for (const r of [sweep, renew]) console.log(r.status === "fulfilled" ? r.value : `failed: ${r.reason}`);
    const failed = [sweep, renew].find((r) => r.status === "rejected");
    if (failed) throw failed.reason;
  },
};

export default worker;
