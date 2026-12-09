/**
 * Runs one fee sweep by hand (lib/sweep.ts); the fee-sweep Worker (workers/sweep.ts) runs it every 5 minutes.
 * Run: FEE_WALLET_KEY=... bun scripts/sweep.ts
 */
import { runSweep } from "../lib/sweep";

const raw = process.env.FEE_WALLET_KEY;
if (!raw) {
  console.log("FEE_WALLET_KEY not set: skipping the fee sweep");
  process.exit(0);
}
runSweep(raw)
  .then((msg) => console.log(msg))
  .catch((e) => {
    console.error(`Fee sweep: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
