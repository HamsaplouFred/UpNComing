"use client";

import { useEffect, useState } from "react";

/**
 * Marks its child list ready once the web fonts have loaded. A block of flowing names reflows when the font swaps
 * in, and on a slow phone that moved every later name (CLS 0.1); CSS keeps the list hidden until then, with a
 * timed fallback so it always shows.
 */
export function FontsReady({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    document.fonts.ready.then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, []);
  return <div className="fonts-gate" data-ready={ready || undefined}>{children}</div>;
}
