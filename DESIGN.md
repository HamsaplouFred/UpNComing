---
# gstack: design-md-format=spec
name: UpNComing
description: Dig night palette (ink ground, cream text, acid lime, cobalt, hot pink; matches the brand banner, retheme 2026-12-08) around the Degen Dig mascot. The tunnel drills from today to the oldest raise; every page below it reads as a core sample, time running downward, every fact a dated layer.
colors:
  ground: "#111014"
  surface: "#1B1A20"
  surface-2: "#25232B"
  border: "#33303A"
  text: "#FFF7E8"
  text-muted: "#B3AEB9"
  card: "#1B1A20"
  edge: "#FFF7E8"
  accent: "#C8FF2E"
  cobalt: "#6F8BFF"
  pink: "#FF4FA3"
  core: "#C8FF2E"
  label: "#FFF7E8"
  on-label: "#111014"
  red: "#FF8F7D"
  green: "#86D6A0"
  grey: "#ABA6B0"
  bar-empty: "#2A2830"
typography:
  display:
    fontFamily: Bricolage Grotesque
    fontWeight: 800
    fontSize: clamp(2.6rem, 1.2rem + 5.6vw, 6.5rem)
    letterSpacing: -0.045em
  body:
    fontFamily: Bricolage Grotesque
    fontSize: 1.0625rem
    lineHeight: 1.6
  label:
    fontFamily: Bricolage Grotesque
    fontSize: 0.8125rem
  mono:
    fontFamily: Chivo Mono
    fontFeature: tnum
rounded:
  sm: 4px
  card: 20px
  tile: 14px
  pill: 999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
components:
  link:
    textColor: "{colors.accent}"
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.card}"
    rounded: "{rounded.pill}"
  card:
    backgroundColor: "{colors.card}"
    border: 2px solid ink
    shadow: 4px 4px 0 ink
    rounded: "{rounded.card}"
  tunnel-tile:
    rounded: "{rounded.tile}"
---

# UpNComing

What ships at https://upncoming.xyz as of 2026-12-07. Tokens live in `web/app/globals.css`; shared pieces in `web/components/`. Where this file and the code disagree, the code is the truth and this file is out of date.

## Concept Card

```
Idea:        The tunnel drills from today down to the oldest raise. Every page under it is a core sample: time runs downward and every fact is a dated layer with its source.
Metaphor:    a borehole log (drill core, strata, depth readings), because the tunnel already says "depth is time"
Signature:   the tunnel dive on the home page, ending on Dig at the core. Below it, every page opens with a bore head and its own slice of the tunnel, and its long lists carry the tunnel's time rail
Emotion:     first 3 seconds: falling into the raises. After that: a calm, exact log you can trust
Motion verb: settle like sediment, and stick like a sticker: things drop a short way and come to rest; buttons and cards lift off their hard shadow and press back onto it
Screenshot:  the cobalt tunnel of real project screens around the lime core, the "Discover. Understand. Fund." card in front
```

Concepts weighed (originality / fit / feasibility / portability, lower portability is better):
- **Core sample (picked):** 4 / 5 / 5 / 2. Anchor: the tunnel already orders raises by date as depth, so the log extends a rule the site has instead of adding a new one.
- Assay office (every fact a hallmark stamped with who tested it and when): 4 / 4 / 4 / 2. Dropped because assaying reads as grading quality, which the product must never do. Its stamp idea survives in the source mark.
- One running clock (every page a single timeline): 3 / 4 / 4 / 3. Too close to a generic changelog.

## Product rules (never change with the look)

Unknown is never 0 and never passing. Three flag colours, notes never counted. Every fact shows its source and when it was checked; claims labelled apart from checks. Evidence, not advice. Every aggregate shows its denominator. Colour is never the only signal. Default sort is raise date, newest first. Counts may order rows (Overview) but are never summed into a score.

## Colors

The palette comes from the logo, Degen Dig (`brand/logo/dig/kit/GUIDELINES.md`). You dive through the cobalt tunnel and surface onto cream pages. The tunnel, the project page's band and the footer keep the night through a scoped `.dark` / `.tunnel` token set.
- Paper: `--bg` #FFF7E8 cream, `--surface` #F7EDDA, `--surface-2` #EFE3CC, `--card` #FFFDF7 for cards.
- Ink #111014 for text, outlines and hard shadows; `--muted` #4A4552; `--border` #E2D5BC; `--line-strong` #8A8170.
- `--accent` #2448E0 deep cobalt: links, the one primary fill, focus rings. 6.4:1 on cream. Never a verdict.
- `--core` #C8FF2E acid lime: the tunnel's core light and everything that says "you are here": the current nav group, layer pills, the depth rail's current tick, lit screens in a page figure, hover floods.
- Night (scoped): ink ground, cream text, lime accent; flags use #FF8F7D and #86D6A0 there. The tunnel stage is a radial cobalt glow (#2F5BFF into #070820), not black.
- Hot pink #FF4FA3 belongs to the logo, the app icon and the home slogan's third word ("Fund."). Keep it off controls and data so it never reads as a red flag.
- Flags on paper: red #A8232A, green #18683F, grey #5C5650, always with an icon (✕ ✓ • ?) and a word.

## Typography

- **Bricolage Grotesque** (Google, `next/font`) for everything that is words: 800 for page titles (clamp(2.6rem, 1.2rem + 5.6vw, 6.5rem), tracking -0.03em, leading 0.95), 700 for section titles and statements, 400 to 600 for text. Body 17px, leading 1.6. Tailwind's `text-sm` is 15px, `text-xs` 13px.
- **Chivo Mono** for figures only: readings, dates in logs, tickers, chips and pills, tabular figures.
- Overview's layer headline (`.stratum-headline`) is the one large count on an inner page: clamp(1.75rem, 3.4vw, 2.75rem), 700, always with its "of N".

## Shapes

- Cards: 20px radius (`--r-card`), 2px ink outline (`--outline`), 4px 4px 0 ink shadow (`--lift`).
- Tunnel screens and thumbnails: 14px (thumbnails 6 to 10px), ink edge, hard shadow, a slight alternating tilt.
- Pills (nav groups, buttons, chips, layer pills, the rail pill): 999px.
- Inputs and selects are pills too, with the same offset shadow.

## Layout

- 12-column grid, max 80rem, outer margin clamp(1.25rem, 4vw, 3.5rem).
- **Header:** logo, three menu groups (Discover, Understand, Fund) as pill buttons with dropdowns, Sign in. The group holding the current page is the lime pill; at 1100px and up it also names the page in a small ink chip ("Discover · What changed"). Phones: logo, Menu button and Sign in; the menu opens one panel listing every group. Coverage, Methodology, About and Corrections live in the footer.
- **Bore head** (every inner page, `components/BoreHead.tsx`): the page title, a readings card (mono `dl`), a lime striped depth rule, then the lede beside the page's **figure**. The figure (`components/BoreTunnel.tsx`) is that page's own slice of the tunnel, drawn from its data, with a caption chip that says in words what it shows:
  - Survival: raises still trading lit, the rest dimmed ("Lit still trading · 19 of 45").
  - Overview: the biggest raises at the mouth, total raised in the caption.
  - People: projects with a founder on 2+ raises lit.
  - Changes: the projects with the most new facts at the mouth.
  - Radar: bare cobalt panels marked "?", one per untracked lead.
  - Compare: the chosen screens turned toward each other instead of rings.
  - Coverage, Watchlist and Wallet keep the plain porthole. Figures are hidden under 768px so phones go straight to the data.
- **Three openings, so inner pages differ.** Mouth (Radar, Overview): the tunnel fills the first screen beside the title, the big reading in its dark far end. Side (Fund, Compare): lede and headline on the left, the porthole on the right, the stat card top right. Wide (Changes, Survival, People): display-size title across the measure, readings as a strip, the figure runs to the window edges, then the lede and the headline side by side. Each wide page draws its own figure from its own data:
  - Changes: the **wall** of every project's screen (200px tiles in `public/tiles/xs`), lit where new facts landed, with a scan line passing slowly down it (off under reduced motion). Hidden under 768px.
  - Survival: a **core sample** (`components/BoreStrata.tsx`): layers of raise age, the same ages as the cohorts (under 7, 7 to 30, 30 to 90, 90+ days, date unknown), newest at the surface and darker with depth. Each layer's label says "N of M still trade"; trading screens lit, unchecked ones dashed. Kept on phones, smaller.
  - People: a **roster** (`components/BoreRoster.tsx`): every name as one block of type, slashes trailing. On 2+ raises lit and marked ×N; pseudonyms in mono with a dashed underline. Kept on phones.
- **Section colours.** The home h1's three words are the three nav groups, and each group's pages wear its colour: Discover (All raises, What changed, Radar) lime `#c8ff2e`, Understand (Overview, Survival, People, Compare) periwinkle `#6f8bff`, Fund (People's fund, Check my bag, Watchlist) pink `#ff4fa3`. One token, `--section`, set from the lit nav pill with `:has()`, recolours only the opening (title, depth rule, lit wall, scan line, headline) and the depth marks; each nav pill carries its own group's colour. Buttons, links, focus and flag colours stay house lime, so pink never sits beside a red flag. Pages outside the groups (About, project pages) stay lime.
- **Headline** (`BoreHead` `headline`): one poster-size lime figure with what it counts and its denominator ("17 · of all 60 raises still trade today…"). That figure is not repeated in the readings card or the lede.
- **Depth marks** (`components/DepthMark.tsx`): every tenth row of People, Radar and each Changes day gets a short striped rule and "20 of 68", like the marks down a borehole log.
- **Strata:** each section is a card with the heading and a lime layer pill ("Layer 2") in columns 1 to 3, the content from column 4. The pill holds one short reading and never wraps; anything longer sits on a plain note line under it.
- **Depth rail** (`components/DepthRail.tsx`) on long lists (Discover, one stop per raise; Changes, one stop per day): at 1400px and up a column of ticks in the left margin under a two-line chip ("Nov 2026 / 3 of 45"), the current tick a lime dot, every tick a link. Narrower: a lime pill in the bottom-left corner with the same reading that opens the full list; it steps aside while you scroll down and comes back when you scroll up.
- **Discover** is a showcase: one pinned section per raise. Left: count and date, the name, the project's one-line description as a labelled claim with source and read date, three facts, "See the evidence". Right: a browser frame (62svh tall on desktop) holding a capture of the project's site that scrolls from its top to its bottom edge while the section is pinned (scroll-driven animation; the pan is computed from the frame's real size with container query units). The text arrives with its frame. Phones: no pinning, frame first. The list ends with a sign-off linking to Compare.
- **Overview:** headline tiles, then three layers by flag colour (Red flags, Green flags, Notes). Each opens with its most common finding as a large count ("✕ 34 of 45: Deployer launched dead tokens") and lists its checks sorted by how many projects each found, with found / clear / unknown bars.
- **Survival:** one layer per signal (Still trading, Still building, Both), the definition in the layer's note, the launchpads inside each as 7d / 30d / 90d cohort bars. Launchpads with fewer than 3 raises get one sentence instead of bars.
- **Compare:** three pill selects, a "Same for all 3" card for flags every chosen project shares, then one column per project listing only its own flags. Phones: results first, one project per screen, a "Change projects" link that jumps to the picker below.
- **People:** rows with stacked project thumbnails, name and badge; each raise reads "project · role" with status, launch date and flag counts on a second line on phones.
- **Project page:** the name and actions on the left, the project's own site screenshot on the right (one column under 1024px, the screenshot after the actions), then a full-bleed surface strip with the four facts in a row (two by two under 900px), so name, site and flags all sit on the first screen.
- **Discover, no capture:** the frame keeps its full height and reads as Unknown (dashed inner edge, hatched ground), the ticker as a lime sticker and "? No capture of this site yet". Social profiles are never captured as a project's site (`scripts/capture-sites.mjs`).
- Empty states are filled on purpose: Compare shows the three newest raises; 404 ("Nothing at this depth.") shows the three newest screens.
- Phone: one column, the reading drops under the title, every target at least 24px (menu links 44px).

## Motion

- **Tunnel:** 8 screens per ring at radius 560px; scroll flies the camera from the newest raise at the mouth to the oldest at the core. The rings spin slowly at rest (the site's idle motion); hovering a screen stops its ring. A time rail on the left reads the date and "n of 45". Near the core the oldest raise's own screen glows in the lime, Dig springs out of his hole (`components/DigPop.tsx`) and the "That was all 45" card with eight ways on rises; that dock is hidden, not just transparent, until you reach it. "List view" stays in the corner until the landing. Phones defer the fourth ring's images until the page has loaded.
- **Page transition** (`app/template.tsx`, React `ViewTransition`): the new page opens as an iris from the screen's centre with a lime rim, while the old page falls back (opacity 0.25, scale 0.94), 620ms. Project screens morph between the tunnel, Discover and the project page.
- **Settle:** sections drop a short way into place; the depth rule draws left to right once.
- **Sticker hovers:** primary buttons and cards lift up-left and their hard shadow grows; pressing pushes them onto the shadow. The home tunnel buttons also flood cream from the bottom. Secondary links (`.go`: breadcrumbs, link rows, "How we check") get the same lime highlighter sweep as inline links. Nav pills and dock cards flood lime from the bottom. Rows grow an accent rule down the left edge. Project names get a lime highlighter. Discover frames rise 6px. The page figures spin slowly like the tunnel.
- **Still at rest, on purpose:** Discover (its frames pan only while you scroll), Compare and the 404 have no idle motion; the tunnel and the page figures carry the site's idle life.
- **Reduced motion:** no spin, no entry motion, no rule drawing, no pan inside frames, no rail sliding; every state and every word still visible.

## Components

- **Tunnel screen:** the project's own site (960px WebP, 560px on phones), 14px corners; name and ticker as cream and lime stickers, the launchpad as a cobalt chip (text, so colour is not the only signal). Hovered screens get a lime ring.
- **Flags:** icon + word + colour, everywhere.
- **Coverage bars:** filled = evidence found; unchecked = dashed outline with "? Unknown".
- **Source mark:** every fact carries its source link and checked time, with a 24px hit area; a lime dot on hover.
- **Claim tag:** dashed pill "CLAIM" on anything a team says about itself.
- **Focus:** 2px accent outline, 2px offset, everywhere; the skip link comes first.

## Decisions Log

| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-12-03 | Initial design system created | /design-consultation from the owner's tunnel reference and the product rules in CLAUDE.md; ideas adopted from an independent "Specimen Descent" proposal: depth is time, mono ticker streaks, notched launchpad corner, shared tally strip |
| 2026-12-03 | Dark only, light theme retired | Evening use scene and the tunnel need a dark ground |
| 2026-12-03 | Tunnel tiles show screenshots of each project's own site | Owner asked for the projects' real look; dead or personal pages fall back to the type-only tile |
| 2026-12-03 | Tunnel ends by landing on the floor behind a figure on the blue dot, black void around, pages in a dock below | Owner found the left-side index low quality and unreadable; matches the reference video's ending |
| 2026-12-03 | Tiles are full-bleed screenshots (960x600) with a thin name bar; dead sites use their Star launch page | Owner wanted no solid-colour tiles and a denser, video-like tunnel |
| 2026-12-03 | No aurora sky | The purple streaks in the reference were the room around the monitor, not the site |
| 2026-12-03 | Blue retired: warm black, off-white text, one gold accent; Chivo + Chivo Mono replace the Instrument pair and JetBrains Mono | Owner found the blue "AI-looking" and the text tiring; palette and pairing dealt by taste-skill for a fintech product. The sections above still describe cobalt and the serif and need a rewrite. |
| 2026-12-03 | Discover is its own page: a column of project screenshots with the facts for the one in view pinned beside it; a Table toggle keeps the sortable list | Owner request; the logo goes to the tunnel, Discover to the wall |
| 2026-12-03 | Header holds five places; Coverage, Methodology, About and Corrections moved to the footer | Less to read on every page |
| 2026-12-04 | Lab paper: light pages, Archivo for all text, Discover index with cursor preview, project night band | Owner said the first pass still looked like the old site and chose the light direction |
| 2026-12-04 | Redesign around "core sample": bore heads, strata, Archivo display, settle motion; tunnel kept as is | Owner kept the tunnel and asked for everything else redesigned (/awwwards after a /jury score of 6.7). Fixes from the jury list folded in. |
| 2026-12-05 | Retheme to the Degen Dig palette: cream ground, ink, deep-cobalt links, lime night accent and tunnel core; header and footer use the Dig logo and wordmark | Owner chose the Dig mascot and asked to retheme the site to match. Fonts unchanged for now. |
| 2026-12-05 | Phone header folds the nav behind a Menu button | The 3-column grid of eight links took about a fifth of every phone screen |
| 2026-12-06 | Sticker pass: Bricolage Grotesque, ink-outlined cards, pill nav, cobalt tunnel, Dig pops out of his hole at the landing; People's fund in the nav; evidence number chips and the summary's model name removed | Owner said the tunnel's black borders looked bad and the pages bland and hard to read, and asked for the chips and model name to go |
| 2026-12-07 | Inner-pages redesign: the depth rail on Discover and Changes; Overview and Survival regrouped into layers; Overview headlines and count-sorted rows | Seven critic rounds plateaued at 7.1 because the inner pages shared one template. Owner approved grouping by colour with count-sorted rows and a large count line per group (the denominator stays). Plan in `docs/specs/inner-pages-redesign.md` |
| 2026-12-07 | Each inner page's porthole drawn from its own data, with a caption; one-line layer pills with a note under them; the lit menu group names the page | Critics kept calling the inner page tops identical and the pills wrapped in the narrow layer column |
| 2026-12-07 | DESIGN.md rewritten to match the live site | The Archivo, "no filled cards" and notched-tile sections were out of date since the sticker pass |
| 2026-12-10 | Award pass (/awwwards) on the Dig look: `.go` links sweep lime instead of growing a dash (the dash also pushed them 17px off the grid); long project names step down a size so the night band starts on the first screen; Discover names in 800; tunnel buttons flood cream; the end dock is `display: none` until reached; one-stop depth rails hidden; Radar's lead panels lit cobalt | Two critic rounds: 7.1, then 7.3. The open item both rounds named is that inner pages share one hero template |
| 2026-12-10 | Home hero keeps "Discover. Understand. Fund." as the h1; the text under it now says plainly what the site is ("Discover 45 early-stage onchain startups raising on Solana. We do the checks for you…") and the button names what it lists ("Browse all 45 startups") | Outside feedback: the slogan alone read like an investment app and nobody could tell what "them" was. The owner kept the slogan and asked for the description to explain: discovery of onchain startups, with the checks done for you |
| 2026-12-13 | Award pass (/awwwards): the project page puts the site screenshot beside the name and the four facts on a lifted surface strip; Dig stands in his hole under reduced motion; Radar's "Show N posts" names its lead for screen readers; never-queued draft proposals no longer read "opened 1 Jan 1970" | Critic scored 7.0: the night band had become the page colour after the dark retheme, so the project page's first screen was half empty and the facts sat below the fold |
| 2026-12-13 | Award pass rounds 2 to 4: a poster-size headline per inner page; About as a statement plus two cards; Fund leads with the 40% rule; Overview folds checks that found nothing; layer pills hold plain readings ("16 checks", "7d · 30d · 90d") instead of "Layer N"; depth marks in long lists; the wide opening with a lit wall of screens; Discover's Unknown frame | Fresh critics: 7.0, 7.2, 7.5. Each round named the shared inner-page opening as the main Design cap |
| 2026-12-13 | Section colours: the h1's lime, periwinkle and pink map to Discover, Understand and Fund on each page's opening and nav pill | Owner's pick after three fresh critics held at 7.3, each naming the look-alike inner pages as the Design cap |
| 2026-12-13 | Per-page openings: Survival a core sample by raise age, People a roster of names; Changes keeps the wall | Owner's pick; the critic after section colours still named the shared wall as the Design cap |
| 2026-12-13 | Tunnel end: the oldest raise's screen fills half the frame (78vw on phones) with a larger date; the closing line is display type on a black band the screens fade under, no longer a pill over them | Critic named the tunnel end as the weakest frame of the signature |
| 2026-12-13 | Lists: layers alternate between a raised card and an open layer on a cream rule; each list's first row is its lead at display size; Radar's other names read "Mentioned with …". Compare's picker moved into the head on every size. Project pages carry their tunnel depth ("Jul 2026 · 23 of 60") linking to Discover at that raise | Critic: one card style everywhere; Compare results below the fold; project pages had no place in the timeline. A 1280px capture size was tried for Discover and dropped: larger than the 1440 WebPs |
| 2026-12-14 | Lists below the opening get layouts of their own: wide layers name themselves at display size; Changes is a wall of project screens (busiest one doubled, an opened card spans the row); Radar leads are dashed "not tracked yet" screens; People is an A to Z index with display letters and a repeat-founder band; Survival is one column per launchpad with one square per raise | Two critics: below each opening the pages were identical rows, so the dig idea dropped out after the first screen |
| 2026-12-14 | Radar cards lead with the post count at display size and a dashed "? Not tracked yet" sticker instead of an empty dashed screen; People letters are full-width rows; Survival squares sit in rows of ten. Compare's default view ranks with the light listDepths query | Critic: 100 dashed "?" tiles read as placeholders; letter columns squeezed names onto two lines; the last square wrapped alone. Compare loaded every project's evidence just to pick the newest three |
| 2026-12-14 | Three openings instead of one skeleton. Mouth (Radar, Overview): the page's tunnel fills the first screen beside the title, its big reading drawn in the dark far end, kept on phones. Wide (Changes, Survival, People): display-size title across the measure, readings as a plain strip, the figure runs to the window edges. Side (Compare, Fund, the rest) keeps the stat card | Critics: every inner page opened with the same title, stat card, ruler and small figure |
| 2026-12-14 | Size and target floors: running text never below 14px (text-xs 13 to 14px; mono labels stay 12.8px), captions and Compare subheads 13px; inline links in dense lists get 3px vertical padding (24px targets); the wide depth rail shows at most 16 ticks, each standing for a run of raises; the home ending's black band covers both lines of its headline | Critics read the dense panels as ~11px and counted sub-24px targets on Changes, People, Discover's rail and the brief's disclosures; the closing headline's second line sat over the last ring |
