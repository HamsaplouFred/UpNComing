// Captures each project's own site for Discover: 1440px wide at 2x, the top 1800px of the page, plus the
// site's own one-line description (shown on Discover as a claim, in their words).
// Usage (playwright must resolve from the working directory):
//   node web/scripts/capture-sites.mjs <projects.json> <out dir>
// projects.json: [{ slug, name, website, launchpad }]. A site that fails to load falls back to its launchpad page.
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const require = createRequire(path.join(process.cwd(), "noop.js"));
const { chromium } = require("playwright");

const [listPath, outDir] = process.argv.slice(2);
if (!listPath || !outDir) throw new Error("usage: capture-sites.mjs <projects.json> <out dir>");
const projects = JSON.parse(await readFile(listPath, "utf8"));
await mkdir(outDir, { recursive: true });

const SOCIAL = /^https?:\/\/(www\.)?(tiktok|instagram|facebook|x|twitter|youtube|linkedin|t)\.(com|me)\//i;
const W = 1440;
const H = 1800;

async function capture(page, url) {
  const res = await page.goto(url, { waitUntil: "load", timeout: 30000 });
  if (!res || res.status() >= 400) throw new Error(`HTTP ${res ? res.status() : "none"}`);
  await page.waitForTimeout(3000);
  const banner = await dismissConsent(page);
  await page.waitForTimeout(500);
  const meta = await page.evaluate(() => {
    const pick = (sel) => document.querySelector(sel)?.getAttribute("content")?.trim() || null;
    return {
      description: pick('meta[name="description"]') || pick('meta[property="og:description"]') || pick('meta[name="twitter:description"]'),
      height: document.documentElement.scrollHeight,
    };
  });
  const height = Math.max(900, Math.min(H, meta.height));
  return { description: meta.description, height, banner };
}

// Cookie and consent banners: decline the privacy-preserving way (never "accept"), in the page or in a consent
// iframe; if nothing can be declined, hide fixed overlays that say cookie or consent so they don't cover the capture.
const DECLINE = /reject( all)?|decline|deny|refuse|necessary only|only necessary|essential only|only essential|use necessary/i;
async function dismissConsent(page) {
  for (const frame of page.frames()) {
    for (const role of ["button", "link"]) {
      const el = frame.getByRole(role, { name: DECLINE }).first();
      if (await el.isVisible().catch(() => false)) {
        await el.click({ timeout: 2000 }).catch(() => {});
        return "declined";
      }
    }
  }
  const hidden = await page.evaluate(() => {
    const re = /cookie|consent|gdpr|onetrust|cookiebot|didomi|usercentrics|cc-window|cmp/i;
    let n = 0;
    for (const el of document.querySelectorAll("body *")) {
      const pos = getComputedStyle(el).position;
      if (pos !== "fixed" && pos !== "sticky") continue;
      const tag = `${el.id} ${el.className} ${el.getAttribute("aria-label") ?? ""}`;
      const text = el.textContent?.slice(0, 600) ?? "";
      if (re.test(tag) || (/cookie|consent/i.test(text) && el.getBoundingClientRect().height < innerHeight * 0.8)) {
        el.style.setProperty("display", "none", "important");
        n++;
      }
    }
    return n;
  });
  return hidden ? "hidden" : null;
}

const browser = await chromium.launch();
const out = [];
for (const p of projects) {
  const ctx = await browser.newContext({ viewport: { width: W, height: 900 }, deviceScaleFactor: 2, locale: "en-US" });
  const page = await ctx.newPage();
  let source = "site";
  let info = null;
  for (const [kind, url] of [["site", p.website], ["launchpad", p.launchpad]]) {
    if (!url) continue;
    // A social profile is a person's page, not the project's site, and usually a login wall or captcha.
    if (SOCIAL.test(url)) {
      console.error(`${p.slug}: ${kind} skipped (social profile ${url})`);
      continue;
    }
    try {
      info = await capture(page, url);
      source = kind;
      break;
    } catch (e) {
      console.error(`${p.slug}: ${kind} failed (${e.message})`);
    }
  }
  if (info) {
    await page.screenshot({ path: path.join(outDir, `${p.slug}.jpg`), type: "jpeg", quality: 80, clip: { x: 0, y: 0, width: W, height: info.height }, fullPage: true });
    const description = info.description ? info.description.replace(/\s+/g, " ").slice(0, 240) : null;
    out.push({ slug: p.slug, source, url: source === "site" ? p.website : p.launchpad, description, height: info.height, capturedAt: new Date().toISOString(), banner: info.banner });
    console.log(`${p.slug}: ${source}, ${info.height}px, ${description ? "description" : "no description"}${info.banner ? `, banner ${info.banner}` : ""}`);
  } else {
    console.log(`${p.slug}: no capture`);
  }
  await ctx.close();
}
await browser.close();
await writeFile(path.join(outDir, "sites.json"), JSON.stringify(out, null, 2));
