import { ViewTransition } from "react";

/** A template remounts on every navigation, so each page leaves and enters through a view transition (globals.css). */
export default function Template({ children }: { children: React.ReactNode }) {
  return (
    <ViewTransition enter="page-in" exit="page-out" default="none">
      <div>{children}</div>
    </ViewTransition>
  );
}
