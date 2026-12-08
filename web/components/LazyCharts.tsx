"use client";

import dynamic from "next/dynamic";

const placeholder = (h: string) => {
  const Placeholder = () => <div className={`${h} w-full animate-pulse rounded-md bg-surface-2`} aria-hidden="true" />;
  return Placeholder;
};

// Charts load after the page (Recharts is the heaviest dependency); the numbers are in the text too.
export const CommitChart = dynamic(() => import("./Charts").then((m) => m.CommitChart), {
  ssr: false,
  loading: placeholder("h-48"),
});
export const RunwayChart = dynamic(() => import("./Charts").then((m) => m.RunwayChart), {
  ssr: false,
  loading: placeholder("h-40"),
});
export const ProfitChart = dynamic(() => import("./Charts").then((m) => m.ProfitChart), {
  ssr: false,
  loading: placeholder("h-52"),
});
