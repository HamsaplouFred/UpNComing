"use client";

import Link from "next/link";
import { useEffect, useRef, useState, ViewTransition } from "react";
import shots from "@/public/tiles/manifest.json";
import { DigPop } from "@/components/DigPop";

export type TunnelProject = {
  slug: string;
  name: string;
  ticker: string | null;
  launchpad: string;
  launchpadSlug: string;
  category: string;
  raiseDate: string | null;
  red: number;
  green: number;
  unknown: number;
};

// World units are CSS px. The tunnel is a cylinder along z; its floor (the core) is where the camera lands.
const PER_RING = 8;
const RADIUS = 560;
const GAP = 24; // black seams between screens
const TILE_H = 270;
const SPACING = TILE_H + GAP;
const PERSPECTIVE = 560; // must match .tunnel-view
const FLOOR_GAP = 40; // floor sits just under the last ring
const EYE = 150; // eye height above the floor once landed
const STAND = 440; // eye distance from the axis once landed; must stay inside RADIUS
const PITCH = 86; // final camera pitch in degrees (90 = looking level across the floor)
const START = 220; // camera starts this far inside the mouth, so the walls fill the frame
const FLY = 0.58; // scroll share spent flying down the tunnel
const LAND = 0.82; // scroll share at which the camera has landed
const HAS_SHOT = new Set<string>(shots);
const ECHO = 12; // empty frames past the last ring, so the tunnel keeps going into the dark
const LIT = 420; // screens this close to the eye are at full light
const FALLOFF = 1100; // then light halves roughly every 760px of depth
const BLUR_MAX = 5; // px of zoom blur at full speed
const BLUR_GAIN = 2.2; // px of blur per px/ms of scroll speed

/** Light on a ring by its depth ahead of the eye: full up close, fading into the dark ahead. */
function light(ringZ: number, eyeZ: number) {
  const ahead = ringZ - eyeZ;
  return ahead <= LIT ? 1 : Math.exp(-(ahead - LIT) / FALLOFF);
}

const PAGES = [
  { href: "/discover", label: "Discover", note: "Every raise, screen by screen" },
  { href: "/market", label: "Overview", note: "Raised, valued, still building" },
  { href: "/changes", label: "What changed", note: "Facts that moved this week" },
  { href: "/coverage", label: "Coverage", note: "How much we could verify" },
  { href: "/compare", label: "Compare", note: "Two to four side by side" },
  { href: "/wallet", label: "Check my bag", note: "Paste a wallet" },
  { href: "/fund", label: "People's fund", note: "Fees paid back to holders" },
  { href: "/methodology", label: "Methodology", note: "How each check is decided" },
];

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const ease = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function month(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }) : "date not recorded";
}

// Rings near the mouth load with the page (only the two nearest at high priority, so they don't queue behind 30 others); deeper rings wait until the page has loaded, so they never hold up the first frame.
const EAGER_RINGS = 4;
// On a phone the nearest ring sits wholly outside the screen (RADIUS is wider than half the viewport) and the camera
// only moves away from it, so its tiles get an empty pixel there instead of a download.
const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

function Tile({ p, ring, show, phoneLater }: { p: TunnelProject; ring: number; show: boolean; phoneLater: boolean }) {
  const shot = HAS_SHOT.has(p.slug);
  return (
    <Link href={`/p/${p.slug}`} tabIndex={-1} className="tunnel-tile no-underline" data-pad={p.launchpadSlug}>
      {shot ? (
        show && (
          // 960px WebP (perspective magnifies near rings well past their 426px layout size); 560px on phones. Made by scripts/tile-webp.mjs.
          <ViewTransition name={`shot-${p.slug}`} share="morph" default="none">
          <picture className="tunnel-pic">
            <source media="(max-width: 640px)" srcSet={ring === 0 || phoneLater ? BLANK : `/tiles/sm/${p.slug}.webp`} />
            <source srcSet={`/tiles/${p.slug}.webp`} type="image/webp" />
            <img src={`/tiles/${p.slug}.jpg`} alt="" width={960} height={600} className="tunnel-shot" decoding="async" fetchPriority={ring < 2 ? "high" : ring < EAGER_RINGS ? "auto" : "low"} draggable={false} />
          </picture>
          </ViewTransition>
        )
      ) : (
        <span className="tunnel-ticker font-mono">{p.ticker ?? p.name}</span>
      )}
      <span className="tunnel-label">
        <span className="truncate">{p.name}</span>
        {p.ticker && <span className="tunnel-tick font-mono">${p.ticker}</span>}
      </span>
    </Link>
  );
}

export function Tunnel({ projects }: { projects: TunnelProject[] }) {
  const ref = useRef<HTMLElement>(null);
  const cameraRef = useRef<HTMLDivElement>(null);
  const introRef = useRef<HTMLDivElement>(null);
  const coreRef = useRef<HTMLDivElement>(null);
  const padRef = useRef<HTMLDivElement>(null);
  const figureRef = useRef<HTMLDivElement>(null);
  const depthRef = useRef<HTMLParagraphElement>(null);
  const voidRef = useRef<HTMLDivElement>(null);
  const blurRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLDivElement>(null);
  const skipRef = useRef<HTMLAnchorElement>(null);
  const bottomRef = useRef<HTMLParagraphElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [deepReady, setDeepReady] = useState(false);
  const total = projects.length;
  const oldest = projects.findLast((p) => p.raiseDate);
  const rings = Math.ceil(total / PER_RING);
  const floor = -((rings - 1) * SPACING + TILE_H / 2 + FLOOR_GAP);
  const travel = (rings - 2.6) * SPACING + PERSPECTIVE; // eye stops two rings short of the core, so the tunnel still frames it

  // The stage sits under the sticky header (globals.css .tunnel-stage), so it needs the header's real height.
  useEffect(() => {
    const header = document.querySelector<HTMLElement>(".site-header");
    const stage = ref.current;
    if (!header || !stage) return;
    const ro = new ResizeObserver(() => stage.style.setProperty("--header-h", `${header.offsetHeight}px`));
    ro.observe(header);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const go = () => setDeepReady(true);
    if (document.readyState === "complete") {
      go();
      return;
    }
    window.addEventListener("load", go, { once: true });
    window.addEventListener("scroll", go, { once: true, passive: true });
    return () => {
      window.removeEventListener("load", go);
      window.removeEventListener("scroll", go);
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    const camera = cameraRef.current;
    const intro = introRef.current;
    const core = coreRef.current;
    const pad = padRef.current;
    const figure = figureRef.current;
    const depth = depthRef.current;
    const voidEl = voidRef.current;
    const blurEl = blurRef.current;
    const end = endRef.current;
    const mark = markRef.current;
    const time = timeRef.current;
    const skip = skipRef.current;
    const bottom = bottomRef.current;
    if (!skip || !bottom) return;
    if (!el || !camera || !intro || !core || !pad || !figure || !depth || !voidEl || !end || !mark || !time) return;
    let introShown: boolean | null = null;
    // Reduced motion: the time rail is shown or hidden, never caught half-faded and unreadable.
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let lastLabel = "";
    let open: boolean | null = null;
    // Zoom blur follows scroll speed: it peaks while flying fast and settles back to sharp a few frames after you stop.
    let lastY = window.scrollY;
    let lastT = performance.now();
    let speed = 0;
    let blurShown = "";

    // Light follows the camera: one custom property per ring, written only when it changes.
    const spins = Array.from(el.querySelectorAll<HTMLElement>(".tunnel-spin"));
    const lit = spins.map(() => "");
    const echoes = el.querySelector<HTMLElement>(".tunnel-echoes");
    let echoShown: boolean | null = null;

    // Only transform, opacity and per-ring light change, so scrolling never restyles the tiles.
    const update = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const p = clamp01(-r.top / (r.height - window.innerHeight));
      const fly = clamp01(p / FLY); // linear, so the camera keeps moving into the landing
      const land = easeInOut(clamp01((p - FLY) / (LAND - FLY)));
      const after = ease(clamp01((p - LAND + 0.04) / (1 - LAND)));

      // Camera point P (the eye sits PERSPECTIVE behind it). Fly: straight down the axis.
      // Land: pitch up to look across the floor while P drops to eye height and backs toward the wall.
      const py = lerp(0, STAND - PERSPECTIVE, land);
      const pz = lerp(-lerp(START, travel, fly), floor + EYE, land);
      camera.style.transform = `rotateX(${land * PITCH}deg) translate3d(0, ${-py}px, ${-pz}px)`;
      const eyeZ = lerp(START, travel, fly) - PERSPECTIVE;
      spins.forEach((s, i) => {
        const v = light(i * SPACING, eyeZ).toFixed(2);
        if (v !== lit[i]) s.style.setProperty("--fog", (lit[i] = v));
      });
      const echoOn = land < 0.02; // they sit under the floor, so they go as soon as the camera starts to land
      if (echoes && echoOn !== echoShown) echoes.style.visibility = (echoShown = echoOn) ? "" : "hidden";

      const introFade = clamp01(1 - p * 14); // gone before the first ring passes, never a ghost over the screens
      intro.style.opacity = String(introFade);
      intro.style.transform = `translateY(${(1 - introFade) * -16}px)`;
      const nowShown = introFade > 0.05;
      if (nowShown !== introShown) intro.toggleAttribute("inert", !(introShown = nowShown));
      intro.style.visibility = nowShown ? "visible" : "hidden";
      mark.style.transform = `translateY(${fly * 100}%)`;
      core.style.opacity = String((1 - land) * (1 - 0.85 * clamp01((fly - 0.65) / 0.3))); // dims as the camera nears it, so the last screens stay visible
      voidEl.style.opacity = String(1 - land);
      if (blurEl && !still) {
        const now = performance.now();
        const raw = Math.abs(window.scrollY - lastY) / Math.max(8, now - lastT);
        lastY = window.scrollY;
        lastT = now;
        speed = Math.max(raw, speed * 0.86);
        const b = Math.min(BLUR_MAX, speed * BLUR_GAIN) * (1 - land);
        const q = b < 0.6 ? "0" : String(Math.round(b)); // whole-pixel steps, so the filter is rebuilt only a few times per fling
        if (q !== blurShown) {
          blurShown = q;
          blurEl.style.setProperty("--blur", `${q}px`);
          blurEl.style.display = q === "0" ? "none" : "";
        }
        if (q !== "0" && !frame) frame = requestAnimationFrame(update); // keep easing down after the last scroll event
      }
      pad.style.opacity = String(land);
      figure.style.opacity = String(clamp01(land * 2.5 - 1.2));
      figure.toggleAttribute("data-up", land > 0.82); // Dig pops out once the camera has nearly landed
      const deep = clamp01((fly - 0.82) / 0.12) * (1 - clamp01(land * 3));
      bottom.style.opacity = String(clamp01(deep * 3)); // solid almost at once: a half-faded card over the glow looked muddy
      bottom.style.display = deep > 0 ? "" : "none"; // out of the page, not just transparent, until the oldest raise is near
      bottom.style.transform = `translate(-50%, -50%) scale(${0.9 + deep * 0.1})`;
      const timeShow = (1 - introFade) * (1 - land);
      time.style.opacity = String(still ? Math.round(timeShow) : timeShow); // appears once the intro card has gone, so it never sits on it
      skip.style.opacity = String(1 - land);
      skip.style.visibility = land > 0.5 ? "hidden" : "visible";
      end.style.opacity = String(clamp01(after * 4)); // fully opaque early, never a half-faded line over the screens
      end.style.transform = `translateY(${(1 - after) * 24}px)`;
      end.style.display = after > 0 ? "" : "none"; // out of the page, not just transparent, until the dig reaches it
      const nowOpen = after > 0.6;
      if (nowOpen !== open) end.toggleAttribute("inert", !(open = nowOpen));

      const ring = Math.min(rings - 1, Math.max(0, Math.floor((lerp(START, travel, fly) - PERSPECTIVE) / SPACING + 1)));
      const first = projects[ring * PER_RING];
      // At the bottom the rail agrees with the "oldest raise" card instead of naming the ring the eye stopped at.
      const label =
        (deep > 0 || land > 0) && oldest // from the oldest-raise card through the landing, the rail never names a younger month
          ? `${month(oldest.raiseDate)} · ${total} of ${total}`
          : first
            ? `${month(first.raiseDate)} · ${Math.min(total, (ring + 1) * PER_RING)} of ${total}`
            : lastLabel;
      if (label !== lastLabel) depth.textContent = lastLabel = label;
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    // Off screen, the spinning rings stop and the 3D layers drop out of compositing.
    const io = new IntersectionObserver(([e]) => el.toggleAttribute("data-off", !e?.isIntersecting));
    io.observe(el);
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
      io.disconnect();
    };
  }, [projects, rings, total, travel, floor, oldest]);

  if (total === 0) return null;
  const tileW = Math.round((2 * Math.PI * RADIUS) / PER_RING) - GAP;

  return (
    <section ref={ref} className="tunnel" aria-labelledby="tunnel-h">
      <div className="tunnel-stage">
        <div className="tunnel-view">
          <div ref={cameraRef} className="tunnel-camera">
            {/* Floor: the dark far end seen down the tunnel, then a small pool of light under Dig's hole. */}
            <div ref={coreRef} className="tunnel-core" style={{ transform: `translateZ(${floor}px)` }} />
            <div ref={padRef} className="tunnel-pad" style={{ transform: `translateZ(${floor + 1}px)` }} />
            <div ref={figureRef} className="tunnel-figure" style={{ transform: `translate3d(0, 0, ${floor}px) rotateX(-90deg)` }}>
              <DigPop />
            </div>

            <div aria-hidden>
              {Array.from({ length: rings }, (_, r) => (
                <div key={r} className="tunnel-ring" style={{ transform: `translateZ(${-r * SPACING}px)` }}>
                  <div
                    className={r % 2 ? "tunnel-spin tunnel-spin-rev" : "tunnel-spin"}
                    style={{ animationDuration: `${90 + r * 15}s`, "--fog": light(r * SPACING, START - PERSPECTIVE).toFixed(2) } as React.CSSProperties}
                  >
                    {projects.slice(r * PER_RING, (r + 1) * PER_RING).map((p, i) => (
                      <div
                        key={p.slug}
                        className="tunnel-slot"
                        style={{
                          width: tileW,
                          height: TILE_H,
                          transform: `rotateZ(${(360 / PER_RING) * i + (r % 2) * (180 / PER_RING)}deg) translateY(${-RADIUS}px) rotateX(-90deg)`,
                        }}
                      >
                        <Tile p={p} ring={r} show={r < EAGER_RINGS || deepReady} phoneLater={r >= 3 && !deepReady} />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              <div className="tunnel-echoes">
                {Array.from({ length: ECHO }, (_, e) => (
                  <div key={e} className="tunnel-ring" style={{ transform: `translateZ(${-(rings + e) * SPACING}px)` }}>
                    {/* Static hairlines with a fixed brightness per ring: no fill, spin or per-frame fade, which cost half the frame rate on phones. */}
                    <div className="tunnel-echo-ring" style={{ "--a": (0.5 * 0.86 ** e).toFixed(3) } as React.CSSProperties}>
                      {Array.from({ length: PER_RING }, (_, i) => (
                        <div
                          key={i}
                          className="tunnel-slot tunnel-echo"
                          style={{
                            width: tileW,
                            height: TILE_H,
                            transform: `rotateZ(${(360 / PER_RING) * i + ((rings + e) % 2) * (180 / PER_RING)}deg) translateY(${-RADIUS}px) rotateX(-90deg)`,
                          }}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* The vanishing point: the far rings sink into black, so the tunnel reads as endless. */}
        <div ref={voidRef} className="tunnel-void" aria-hidden />
        {/* Motion blur: the edges smear while you fly, the centre you are heading for stays sharp. */}
        <div ref={blurRef} className="tunnel-blur" style={{ display: "none" }} aria-hidden />

        {/* Flat layer over the scene: nothing in the tunnel can cut through it. */}
        <div ref={introRef} className="tunnel-intro">
          <h1 id="tunnel-h" className="tunnel-slogan">
            <span>Discover.</span> <span>Understand.</span> <span>Fund.</span>
          </h1>
          {/* Says plainly what the site is (Solana's request: help investors evaluate the teams behind early-stage startup tokens). */}
          <p>
            Discover {total} early-stage onchain startups raising on Solana. We do the checks for you: who the team is, what they
            ship, and what the token and treasury hold.{" "}
            <span className="tunnel-intro-more">Every fact links to its source, and anything we couldn&apos;t check says unknown. </span>
            <span className="if-hover">Each screen is one startup&apos;s own website; click it to see what we found.</span>
            <span className="if-touch">Each screen is one startup&apos;s own website; tap it to see what we found.</span>
          </p>
          <div className="tunnel-intro-actions">
            <Link href="/discover" className="tunnel-btn no-underline">
              Browse all {total} startups <span aria-hidden>→</span>
            </Link>
            <Link href="/methodology" className="tunnel-btn tunnel-btn-alt no-underline">
              How we check
            </Link>
          </div>
          <p className="tunnel-hint" aria-hidden>
            Scroll to go back in time <span>↓</span>
          </p>
        </div>

        {/* Time bar: the tunnel's depth read as dates, newest at the top. */}
        <div ref={timeRef} className="tunnel-time" aria-hidden>
          <div className="tunnel-time-rail">
            <div ref={markRef} className="tunnel-time-mark">
              <p ref={depthRef} className="tunnel-depth font-mono tabular" />
            </div>
          </div>
        </div>
        {/* Past the last ring the camera sees only the core: say where it is. */}
        <p ref={bottomRef} className="tunnel-bottom" aria-hidden>
          {oldest && HAS_SHOT.has(oldest.slug) && (
            // The oldest raise's own screen, so the core frames a real site instead of empty glow. Loads only once the deep rings do.
            // eslint-disable-next-line @next/next/no-img-element -- static webp tile
            <img src={deepReady ? `/tiles/${oldest.slug}.webp` : BLANK} alt="" width={960} height={600} className="tunnel-bottom-shot" />
          )}
          <strong>{month(oldest?.raiseDate ?? null)}</strong>
          {oldest ? `${oldest.name}, the oldest raise we track` : "the oldest raise we track"}
        </p>
        <Link ref={skipRef} href="/discover" className="tunnel-skip no-underline">
          List view
        </Link>

        <div ref={endRef} className="tunnel-end" style={{ display: "none" }} inert>
          <h2 className="leading-[1.05] tracking-[-0.03em] text-text">
            That was all {total}. <em>Dig into the evidence.</em>
          </h2>
          <nav aria-label="Explore UpNComing">
            <ul className="tunnel-dock">
              {PAGES.map((pg) => (
                <li key={pg.href}>
                  <Link href={pg.href} className="tunnel-dock-link no-underline">
                    <span className="font-semibold text-text">
                      {pg.label} <span className="tunnel-dock-arrow">→</span>
                    </span>
                    <span className="text-sm text-muted">{pg.note}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </div>
    </section>
  );
}
