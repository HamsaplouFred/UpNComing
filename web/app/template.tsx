import { ViewTransition } from "react";

/** A template remounts on every navigation, so each page leaves and enters through a view transition (globals.css). */
export default function Template({ children }: { children: React.ReactNode }) {
  return (
    <ViewTransition enter="page-in" exit="page-out" default="none">
      {/* Opaque, so the transition's lime rim (globals.css) shows only at the edge of the opening page. */}
      <div className="bg-bg">{children}</div>
    </ViewTransition>
  );
}
