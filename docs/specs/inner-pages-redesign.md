# Inner pages redesign: the core sample goes all the way down

Status: plan, 2026-12-07. Owner decides the open questions at the bottom before phase 1.

## Why

Seven critic rounds took the site from 6.7 to 7.1–7.2, then it stopped moving. Every critic gives the same reason for holding Design and Creativity at 7: home is a tunnel, but the eight inner pages share one template (title, stat card, rule, intro, porthole) and their bodies are long flat lists the idea never touches. DESIGN.md's concept card already says "every page under it is a core sample: time runs downward and every fact is a dated layer". Today only the headers do that. This plan makes the bodies do it.

Product rules stay exactly as they are: unknown is never 0 or passing, every aggregate shows its denominator, notes are never counted, evidence not advice, colour never the only signal, projects default to newest first.

## One shared device: the depth rail

The home tunnel already has the site's best navigation idea: a thin rail with a lime dot and a mono chip ("Sept 2026 · 16 of 45") that says where you are in time. The inner pages get the same rail, built once (`components/DepthRail.tsx`) and used on every long list.

- Desktop: a sticky rail down the left margin of the list. One tick per layer (a project, a date, a person), the current one in lime, the chip reading "Nov 2026 · 3 of 45". Clicking a tick jumps to that layer, so it is also the jump-ahead the critics asked for on a 61,000px page.
- Phone: the chip only, stuck under the header, with the same reading; tapping it opens a short list of layers to jump to.
- Plain links to `#anchors`; the reading updates on a scroll-driven timeline where supported, with an IntersectionObserver fallback. Under reduced motion it still jumps, but the dot doesn't slide.
- It replaces the decorative striped depth rule on these pages, so the header gets lighter, not heavier.

## Page by page (most score first)

1. **Discover** (61,526px tall): the depth rail with 45 stops, one per raise, labelled by month; launchpad chips (MetaDAO · Star · Independent) that filter the list; recapture the two weak frames (Haga shows a grey stats panel, Skills.Poker is almost black).
2. **Overview**: stop listing 27 identical bar rows in a fixed order. Three strata (red flags, green flags, notes), each opening with one large neutral headline from its most common finding (shaped like "N of 45: no public code found", with the real count), then its rows sorted by how many projects each check found. The bars stay, unknown stays dashed, and every number keeps its "of 45".
3. **Changes**: each date group becomes a layer on the rail ("Layer 1 · 7 Dec 2026 · 11 facts"); fix the highlighter that sits low on project names.
4. **Survival**: one card per signal (Still trading, Still building, Both) with the launchpads as rows inside, instead of one card per launchpad repeating the same three bars. The legend pill appears once. Cohorts read as depth: 7d, 30d, 90d drawn as three nested bands.
5. **People**: rows become two fixed lines (name and badge; then project, role, date and "✕ 1 red, ✓ 2 green" kept on one line), with meta at 15px. The rail jumps by first letter.
6. **Compare** on phones: cards at about 85% width so the next project peeks in; the "Swipe sideways" sentence goes.
7. **Radar**: the rail by day; where a lead matches a tracked project, its thumbnail sits on the row.
8. **Home phone LCP** (2.65s): a 390px-wide image for the first ring's screens.

The porthole stays in the page headers on desktop; the rail is what carries the idea down the page.

## Phases (each one ships, deploys on your OK, and gets rescored)

- **Phase 1: the rail + Discover + Changes.** The rail is the shared piece, and Discover is where it pays most.
- **Phase 2: Overview + Survival.** Data pages regrouped into strata.
- **Phase 3: People, Compare, Radar, home phone image.**
- **Phase 4: DESIGN.md catch-up.** Several sections still describe Archivo, "no filled cards" and the old tunnel tiles; the sticker pass superseded them. Rewrite to match what ships.

## Open questions for the owner

1. **Overview order** (decided 2026-12-07: group by colour, sort by count): may the checks be grouped by colour and sorted by how many projects each found, instead of the fixed rule order? The counts never become a score; they only order the rows.
2. **Overview headlines** (decided 2026-12-07: yes, with the denominator): is a large "N of 45: no public code found" style line acceptable, or does a big number read as a verdict? The denominator stays, and the line is a count, not a judgement.
3. **Discover filters:** launchpad chips hide projects from the list. Keep them, or only use the rail to jump?
