// Make Discover's WebP showcase images from the full-page JPEG captures: 960px, 1440px and 2880px wide.
// Run after adding or replacing a capture:  node web/scripts/shot-webp.mjs
import { readdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const dir = path.join(path.dirname(new URL(import.meta.url).pathname), "../public/shots");
const bases = (await readdir(dir)).filter((f) => f.endsWith(".jpg") && !f.includes("@2x"));
if (bases.length === 0) throw new Error(`no .jpg captures in ${dir}`);
for (const f of bases) {
  const slug = f.slice(0, -4);
  const one = sharp(path.join(dir, f));
  await one.clone().resize({ width: 960 }).webp({ quality: 68 }).toFile(path.join(dir, `${slug}-960.webp`));
  await one.clone().webp({ quality: 70 }).toFile(path.join(dir, `${slug}.webp`));
  await sharp(path.join(dir, `${slug}@2x.jpg`)).webp({ quality: 62 }).toFile(path.join(dir, `${slug}@2x.webp`));
}
process.stdout.write(`wrote ${bases.length * 3} webp captures\n`);
