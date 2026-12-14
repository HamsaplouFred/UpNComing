"use client";

import { useEffect, useState } from "react";

/** One stop on the rail: the element it jumps to, a short reading for the chip, and a full name for screen readers. */
export type Layer = { id: string; chip: string; label: string };

/**
 * The home tunnel's time rail, brought down into the long lists: one tick per layer, the one in view in lime, and a
 * chip reading where you are ("Nov 2026 · 3 of 45"). Every tick is a link, so it is also how to jump ahead.
 * Wide screens get the rail in the left margin; narrower ones a pill in the corner that opens the same list.
 */
export function DepthRail({ layers, label }: { layers: Layer[]; label: string }) {
  const [current, setCurrent] = useState(0);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const order = new Map(layers.map((l, i) => [l.id, i]));
    const els = layers.map((l) => document.getElementById(l.id)).filter((el): el is HTMLElement => el !== null);
    if (els.length === 0) return;
    // The layer crossing a band just above the middle of the screen is the one you are reading.
    const reading = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setCurrent(order.get(e.target.id) ?? 0);
      },
      { rootMargin: "-40% 0px -55% 0px" },
    );
    // The rail shows while a layer is on screen. Below 1400px it is a pill in the bottom corner, so there it waits
    // until a layer reaches the upper part of the screen and never sits on the first card's top edge.
    const pill = matchMedia("(max-width: 1399px)").matches;
    const onScreen = new Set<Element>();
    const presence = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) onScreen.add(e.target);
          else onScreen.delete(e.target);
        }
        setLive(onScreen.size > 0);
      },
      { rootMargin: pill ? "0px 0px -40% 0px" : "0px" },
    );
    for (const el of els) {
      reading.observe(el);
      presence.observe(el);
    }
    return () => {
      reading.disconnect();
      presence.disconnect();
    };
  }, [layers]);

  // The phone pill steps aside while you scroll down and returns on the way up (CSS only applies it under 1400px).
  const [away, setAway] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) < 8) return;
      setAway(y > last);
      last = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const here = layers[current];
  if (!here || layers.length < 2) return null; // one stop is not a depth: "1 of 1" told the reader nothing
  const reading = `${here.chip} · ${current + 1} of ${layers.length}`;
  // At most 16 ticks, so each is a 24px+ target: with 60 raises a tick stands for a run of them and opens its first.
  const step = Math.ceil(layers.length / 16);
  const stops = layers.map((l, i) => ({ l, i })).filter(({ i }) => i % step === 0);

  return (
    <nav className="depth-rail" data-live={live} data-away={away} aria-label={label}>
      <div className="depth-rail-wide">
        <p className="depth-rail-chip">
          <span>{here.chip}</span>
          <span>
            {current + 1} of {layers.length}
          </span>
        </p>
        <ol className="depth-rail-ticks" style={{ "--n": stops.length } as React.CSSProperties}>
          {stops.map(({ l, i }) => (
            <li key={l.id}>
              {/* aria-label, not hidden text: the pill's list already carries the same words once in the page text. */}
              <a
                href={`#${l.id}`}
                data-chip={l.chip}
                aria-label={l.label}
                aria-current={current >= i && current < i + step ? "location" : undefined}
              />
            </li>
          ))}
        </ol>
      </div>
      <details className="depth-rail-pill">
        <summary>
          <span className="depth-rail-dot" aria-hidden /> {reading}
        </summary>
        <ol>
          {layers.map((l, i) => (
            <li key={l.id}>
              <a
                href={`#${l.id}`}
                aria-current={i === current ? "location" : undefined}
                onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")}
              >
                {l.label}
              </a>
            </li>
          ))}
        </ol>
      </details>
    </nav>
  );
}
