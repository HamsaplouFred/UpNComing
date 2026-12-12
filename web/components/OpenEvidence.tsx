"use client";

import { useEffect } from "react";

/** The Evidence table sits in a closed <details>. When a citation (#ev-123) is followed, open it and
 * bring the row into view, so every citation lands on its source. */
export function OpenEvidence() {
  useEffect(() => {
    const open = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!id.startsWith("ev-")) return;
      const row = document.getElementById(id);
      const fold = row?.closest("details");
      if (!row || !fold) return;
      if (!fold.open) fold.open = true;
      row.scrollIntoView({ block: "center" });
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return null;
}
