"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export type NavGroup = { label: string; items: { href: string; label: string; note: string }[] };

// The menu follows the slogan: three groups (Discover, Understand, Fund). On desktop each group is a disclosure
// button with a dropdown; on phones (CSS, max-width 640px) a Menu button opens one panel with every group listed.
export function NavLinks({ groups }: { groups: NavGroup[] }) {
  const path = usePathname();
  const [open, setOpen] = useState(false); // phone panel
  const [group, setGroup] = useState<string | null>(null); // desktop dropdown
  const ref = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open && !group) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setGroup(null);
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setGroup(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open, group]);

  const close = () => {
    setOpen(false);
    setGroup(null);
  };
  const isCurrent = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));

  return (
    <>
      <button
        type="button"
        className="nav-toggle"
        aria-expanded={open}
        aria-controls="main-nav-list"
        onClick={() => setOpen(!open)}
      >
        <span>{open ? "Close" : "Menu"}</span>
        <span aria-hidden className="nav-toggle-icon" />
      </button>
      <ul id="main-nav-list" ref={ref} className="nav-groups" data-open={open || undefined}>
        {groups.map((g) => {
          const id = `nav-${g.label.toLowerCase()}`;
          const here = g.items.find((i) => isCurrent(i.href));
          return (
            <li key={g.label} className="nav-group">
              <button
                type="button"
                className="nav-group-btn"
                aria-expanded={group === g.label}
                aria-controls={id}
                data-current={here ? true : undefined}
                data-group={g.label.toLowerCase()}
                onClick={() => setGroup(group === g.label ? null : g.label)}
              >
                {g.label}
                {/* The lit group also names the page you are on, so "Discover" lit on What changed reads as "you are here". */}
                {here && <span className="nav-group-here">{here.label}</span>}
                <span aria-hidden className="nav-caret" />
              </button>
              <ul id={id} className="nav-panel" data-open={group === g.label || undefined}>
                {g.items.map((n) => (
                  <li key={n.href}>
                    <Link href={n.href} className="nav-item no-underline" onClick={close} aria-current={isCurrent(n.href) ? "page" : undefined}>
                      <span className="nav-item-label">{n.label}</span>
                      <span className="nav-item-note">{n.note}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </>
  );
}
