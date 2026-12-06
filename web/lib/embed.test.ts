import { describe, expect, test } from "bun:test";
import { embedHtml, esc, MAX_FLAGS, topFlags } from "./embed";
import type { Coverage, FlagRow } from "./types";

const flag = (ruleId: string, color: FlagRow["color"], triggered: boolean | null): FlagRow => ({ ruleId, color, triggered, detail: "", evidenceIds: [] });
const coverage: Coverage = {
  scores: { traction: 2, build: 1, runway: null, market: 0, safety: 2 },
  reasons: {},
  evidenceIds: {},
  total: 5,
  computedAt: null,
};
const base = { slug: "x", name: "Acme", ticker: "ACME", launchpad: "Star", coverage, checkedAt: null };

describe("embed", () => {
  test("escapes names so a project title can't inject markup", () => {
    expect(esc(`<script>"&'`)).toBe("&#60;script&#62;&#34;&#38;&#39;");
    expect(embedHtml({ ...base, name: "<b>x</b>", flags: [] }, "https://s", false)).not.toContain("<b>x</b>");
  });
  test("red flags come first and only triggered ones show", () => {
    const flags = [flag("g", "green", true), flag("r", "red", true), flag("u", "red", null), flag("n", "red", false)];
    expect(topFlags(flags).map((f) => f.ruleId)).toEqual(["r", "g"]);
  });
  test("unknown coverage stays unknown, never 0", () => {
    const html = embedHtml({ ...base, flags: [] }, "https://s", false);
    expect(html).toContain("? Unknown");
    expect(html).toContain('class="u"');
    expect(html).toContain('href="https://s/p/x"');
  });
  test("long flag lists fold into a count", () => {
    const flags = Array.from({ length: MAX_FLAGS + 2 }, (_, i) => flag(`r${i}`, "red", true));
    expect(embedHtml({ ...base, flags }, "https://s", true)).toContain("+ 2 more");
  });
});
