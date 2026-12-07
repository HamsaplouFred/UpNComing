import type { MetadataRoute } from "next";
import { query } from "@/lib/db";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = process.env.SITE_URL || "http://localhost:3000";
  const projects = await query<{ slug: string }>("SELECT slug FROM projects WHERE status = 'active' ORDER BY slug");
  const lastModified = new Date(); // pages re-render from the hourly data, so "now" is when this copy was made
  const pages = [
    "",
    "/discover",
    "/changes",
    "/radar",
    "/market",
    "/survival",
    "/people",
    "/compare",
    "/coverage",
    "/wallet",
    "/fund",
    "/methodology",
    "/about",
    "/corrections",
  ];
  return [
    ...pages.map((p) => ({ url: `${base}${p}`, lastModified })),
    ...projects.map((p) => ({ url: `${base}/p/${p.slug}`, lastModified, changeFrequency: "daily" as const })),
  ];
}
