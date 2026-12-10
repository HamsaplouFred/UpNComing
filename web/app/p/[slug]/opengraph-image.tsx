import { ImageResponse } from "next/og";
import { notFound } from "next/navigation";
import { getProject } from "@/lib/data";
import { topFlags } from "@/lib/embed";
import { RULES } from "@/lib/rules";
import { CATEGORIES, type Coverage } from "@/lib/types";
import { CATEGORY_LABEL } from "@/components/ui";

// The link preview for a shared project page: its flags in the Dig palette (DESIGN.md), so every share shows the evidence.
export const revalidate = 2700;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "The project's red and green flags on UpNComing";

const C = { ground: "#111014", surface: "#1B1A20", border: "#33303A", empty: "#2A2830", text: "#FFF7E8", muted: "#B3AEB9", accent: "#C8FF2E", red: "#FF8F7D", green: "#86D6A0", grey: "#ABA6B0" };
const COLOR = { red: C.red, green: C.green, info: C.grey } as const;
const MAX = 3;

// shortcut: Bricolage loads from Google Fonts at render (cached per worker); if Google is unreachable the image
// falls back to next/og's built-in font. Bundle the TTFs if that fallback ever shows up in shared previews.
type Font = { name: string; data: ArrayBuffer; weight: 400 | 800; style: "normal" };
let fonts: Promise<Font[]> | null = null;

async function loadFont(weight: 400 | 800): Promise<Font> {
  const css = await (await fetch(`https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@${weight}`)).text();
  const url = css.match(/src: url\((.+?)\) format\('truetype'\)/)?.[1];
  if (!url) throw new Error(`Google Fonts sent no TTF for Bricolage ${weight}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Bricolage ${weight} download failed: HTTP ${res.status}`);
  return { name: "Bricolage", data: await res.arrayBuffer(), weight, style: "normal" };
}

async function bricolage(): Promise<Font[] | undefined> {
  fonts ??= Promise.all([loadFont(400), loadFont(800)]);
  try {
    return await fonts;
  } catch (error) {
    fonts = null; // retry on the next render
    console.error("og font load failed", error);
    return undefined;
  }
}

// Drawn, not typed: the built-in font has no ✕ ✓ glyphs. Colour is never the only signal, so each flag keeps an icon.
function Icon({ kind, px = 26 }: { kind: "red" | "green" | "info" | "unknown"; px?: number }) {
  const stroke = kind === "unknown" ? C.grey : COLOR[kind];
  const path = { red: "M5 5 L19 19 M19 5 L5 19", green: "M4 12.5 L9.5 18 L20 6", info: "", unknown: "" }[kind];
  return (
    <svg width={px} height={px} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
      {kind === "info" && <circle cx="12" cy="12" r="4" fill={stroke} stroke="none" />}
      {kind === "unknown" && <circle cx="12" cy="12" r="8" strokeDasharray="3 3" strokeWidth={2} />}
      {path && <path d={path} />}
    </svg>
  );
}

// Same rules as the site's CoverageBars: two bars per area, the score written out, unknown dashed and never 0.
function Bars({ coverage }: { coverage: Coverage | null }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", width: 370, marginLeft: 48, flexShrink: 0 }}>
      <div style={{ display: "flex", fontSize: 22, color: C.muted, paddingBottom: 10 }}>Evidence coverage</div>
      {!coverage && <div style={{ display: "flex", fontSize: 24, color: C.grey, paddingTop: 12, borderTop: `1px solid ${C.border}` }}>? Not scored yet</div>}
      {coverage &&
        CATEGORIES.map((c) => {
          const s = coverage.scores[c];
          return (
            <div key={c} style={{ display: "flex", alignItems: "center", fontSize: 22, padding: "6px 0", borderTop: `1px solid ${C.border}` }}>
              <div style={{ display: "flex", width: 112 }}>{CATEGORY_LABEL[c]}</div>
              {[0, 1].map((i) => (
                <div
                  key={i}
                  style={{ display: "flex", width: 44, height: 14, marginRight: 6, flexShrink: 0, borderRadius: 3, ...(s === null ? { border: `2px dashed ${C.grey}` } : { background: i < s ? C.accent : C.empty }) }}
                />
              ))}
              <div style={{ display: "flex", marginLeft: 10, color: C.muted, whiteSpace: "nowrap" }}>{s === null ? "? Unknown" : `${s}/2`}</div>
            </div>
          );
        })}
    </div>
  );
}

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = await getProject(slug);
  if (!p) notFound();
  const known = p.flags.filter((f) => f.color !== "info");
  const red = known.filter((f) => f.color === "red" && f.triggered === true).length;
  const green = known.filter((f) => f.color === "green" && f.triggered === true).length;
  const unknown = known.filter((f) => f.triggered === null).length;
  const top = topFlags(p.flags);
  const ticker = p.ticker ? `$${p.ticker.replace(/^\$/, "")}` : null;
  const font = await bricolage();
  const counts = [
    { kind: "red" as const, n: red, label: "red" },
    { kind: "green" as const, n: green, label: "green" },
    { kind: "unknown" as const, n: unknown, label: "unknown" },
  ];

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: C.ground, color: C.text, padding: "48px 64px", fontFamily: font ? "Bricolage" : undefined }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 26, color: C.muted }}>
          <div style={{ display: "flex", color: C.text, fontSize: 30, fontWeight: 800, letterSpacing: "-0.02em" }}>
            UpNComing
            <svg width="20" height="20" viewBox="0 0 24 24" style={{ marginLeft: 4, marginTop: -8 }}>
              <path d="M12 0 L14.5 9.5 L24 12 L14.5 14.5 L12 24 L9.5 14.5 L0 12 L9.5 9.5 Z" fill={C.accent} />
            </svg>
          </div>
          <div style={{ display: "flex" }}>{p.launchpad.slug === "independent" ? "Solana startup" : `${p.launchpad.name} raise`}</div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", marginTop: 28, columnGap: 24 }}>
          <div style={{ display: "flex", fontSize: p.name.length > 22 ? 52 : p.name.length > 14 ? 62 : 72, fontWeight: 800, letterSpacing: "-0.045em", lineHeight: 1 }}>{p.name}</div>
          {ticker && <div style={{ display: "flex", fontSize: 38, color: C.accent }}>{ticker}</div>}
        </div>
        <div style={{ display: "flex", gap: 40, marginTop: 22, fontSize: 32 }}>
          {counts.map((c) => (
            <div key={c.label} style={{ display: "flex", alignItems: "center", gap: 10, color: c.kind === "unknown" ? C.grey : COLOR[c.kind] }}>
              <Icon kind={c.kind} px={30} />
              {`${c.n} ${c.label}`}
            </div>
          ))}
        </div>
        <div style={{ display: "flex", marginTop: 18, flexGrow: 1 }}>
        <div style={{ display: "flex", flexDirection: "column", flexGrow: 1, paddingTop: 34 }}>
          {top.length === 0 && <div style={{ display: "flex", fontSize: 28, color: C.muted, paddingTop: 14 }}>No flags or notes triggered yet.</div>}
          {top.slice(0, MAX).map((f) => (
            <div key={f.ruleId} style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 28, padding: "9px 0", borderTop: `1px solid ${C.border}`, color: f.color === "info" ? C.muted : C.text }}>
              <Icon kind={f.color} />
              {RULES[f.ruleId]?.title ?? f.ruleId}
            </div>
          ))}
          {top.length > MAX && <div style={{ display: "flex", fontSize: 24, color: C.muted, paddingTop: 6, paddingBottom: 12 }}>{`+ ${top.length - MAX} more`}</div>}
        </div>
        <Bars coverage={p.coverage} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 24, color: C.muted }}>
          <div style={{ display: "flex" }}>Every fact with its source. Evidence, not advice.</div>
          <div style={{ display: "flex", color: C.accent }}>upncoming.xyz</div>
        </div>
      </div>
    ),
    { ...size, fonts: font },
  );
}
