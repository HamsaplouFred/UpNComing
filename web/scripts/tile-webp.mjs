// Make the tunnel's WebP tiles from the JPEG tiles: a full 960px copy, a 560px phone copy and a 200px copy for the page walls.
// Run after adding or replacing a tile:  node web/scripts/tile-webp.mjs
import { readdir, mkdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const dir = path.join(path.dirname(new URL(import.meta.url).pathname), "../public/tiles");
await mkdir(path.join(dir, "sm"), { recursive: true });
await mkdir(path.join(dir, "xs"), { recursive: true });

const jpgs = (await readdir(dir)).filter((f) => f.endsWith(".jpg"));
if (jpgs.length === 0) throw new Error(`no .jpg tiles in ${dir}`);
for (const f of jpgs) {
  const slug = f.slice(0, -4);
  const src = sharp(path.join(dir, f));
  await src.clone().webp({ quality: 70 }).toFile(path.join(dir, `${slug}.webp`));
  await src.clone().resize({ width: 560 }).webp({ quality: 60 }).toFile(path.join(dir, "sm", `${slug}.webp`));
  await src.clone().resize({ width: 200 }).webp({ quality: 55 }).toFile(path.join(dir, "xs", `${slug}.webp`));
}
process.stdout.write(`wrote ${jpgs.length * 3} webp tiles\n`);
