/**
 * The fee-sweep Worker: every 5 minutes, pays the fee wallet's wSOL fees 60% to our personal wallet and 40% to the
 * people's fund (lib/sweep.ts). Config: wrangler.sweep.jsonc. Deploy: bun run deploy:sweep.
 * Secrets (bunx wrangler secret put NAME -c wrangler.sweep.jsonc): FEE_WALLET_KEY and HELIUS_API_KEY (required: the
 * public Solana RPC refuses Workers with HTTP 403).
 */
import { runSweep } from "../lib/sweep";

type Env = { FEE_WALLET_KEY?: string };

const worker = {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    if (!env.FEE_WALLET_KEY) {
      console.log("FEE_WALLET_KEY not set: skipping the fee sweep");
      return;
    }
    // Throwing marks the run as failed in the Cloudflare dashboard; the next run retries 5 minutes later.
    console.log(await runSweep(env.FEE_WALLET_KEY));
  },
};

export default worker;
