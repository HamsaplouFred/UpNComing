import { AREAS, AREA_LABEL, REAL, loadProjects, money, date, shot, esc, host, param, filterSort, reduced } from "../shared/lib.js";

const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789$.";

// Split-flap: each character cycles through glyphs, then settles left to right.
function flap(el, text, delay = 0) {
  const chars = [...String(text)];
  el.setAttribute("aria-label", text);
  el.innerHTML = `<span class="cells" aria-hidden="true">${chars.map(() => `<span class="cell"></span>`).join("")}</span>`;
  const cells = [...el.querySelectorAll(".cell")];
  if (reduced()) { cells.forEach((c, i) => (c.textContent = chars[i])); return; }
  cells.forEach((c, i) => {
    const settleAt = delay + 260 + i * 45;
    const start = performance.now();
    c.classList.add("spin");
    const tick = (t) => {
      if (t - start >= settleAt) { c.textContent = chars[i]; c.classList.remove("spin"); return; }
      c.textContent = chars[i] === " " ? " " : GLYPHS[(Math.random() * GLYPHS.length) | 0];
      setTimeout(() => requestAnimationFrame(tick), 55);
    };
    requestAnimationFrame(tick);
  });
}

const evBars = (p) =>
  `<span class="ev" role="img" aria-label="${p.knownAreas ? `${p.evidence} of ${p.knownAreas * 2} evidence points, ${5 - p.knownAreas} areas unknown` : "Not checked yet"}">${AREAS.map((a) => {
    const s = p.coverage?.[a];
    return `<b class="${s === null || s === undefined ? "u" : s ? `k${s}` : ""}"></b>`;
  }).join("")}</span>`;

const link = (p) => `project.html?slug=${encodeURIComponent(p.slug)}`;
const short = (s, n) => (s.length > n ? s.slice(0, n - 1) + "." : s).toUpperCase();

function home(projects) {
  document.getElementById("tracked").textContent = `${projects.length} Solana startups tracked`;
  document.getElementById("browse").innerHTML = `Browse all ${projects.length} <span class="arr" aria-hidden="true">&rarr;</span>`;
  const rows = filterSort(projects, {}).slice(0, 8);
  const board = document.getElementById("board");
  board.innerHTML = `
    <div class="board-head"><strong id="board-h">Arrivals</strong><span>Newest raises</span></div>
    <table><thead><tr><th>Date</th><th>Startup</th><th class="hide-sm">Pad</th><th class="hide-sm">Raised</th><th>Evidence</th></tr></thead>
    <tbody>${rows.map((p, i) => `<tr class="row" data-i="${i}">
      <td class="mono">${p.date ? new Date(p.date).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }).toUpperCase() : "--"}</td>
      <td><a href="${link(p)}" data-flap="${esc(short(p.name, 14))}"></a></td>
      <td class="hide-sm"><span class="tag">${esc(p.launchpad)}</span></td>
      <td class="hide-sm mono">${money(p.raised)}</td>
      <td>${evBars(p)}</td></tr>`).join("")}</tbody></table>
    <div class="peek" aria-hidden="true"><img alt=""></div>
    <div class="board-foot"><span>Evidence bars: Traction, Code, Runway, Market, Safety. Dashed = unknown.</span><a href="discover.html">All ${projects.length}</a></div>`;
  board.querySelectorAll("[data-flap]").forEach((el, i) => flap(el, el.dataset.flap, i * 120));

  const peek = board.querySelector(".peek");
  board.querySelectorAll("tr.row").forEach((tr) => {
    const p = rows[tr.dataset.i];
    tr.addEventListener("click", (e) => { if (!e.target.closest("a")) location.href = link(p); });
    tr.addEventListener("pointerenter", () => {
      const src = shot(p);
      peek.classList.toggle("on", !!src);
      if (src) peek.querySelector("img").src = src;
    });
  });
  board.addEventListener("pointerleave", () => peek.classList.remove("on"));

  // Idle: the board keeps updating, one row re-flaps every few seconds.
  if (!reduced()) {
    const cells = [...board.querySelectorAll("[data-flap]")];
    setInterval(() => {
      if (document.hidden) return;
      const el = cells[(Math.random() * cells.length) | 0];
      flap(el, el.dataset.flap);
    }, 3800);
  }

  seq(projects);
  const withShots = projects.filter((p) => p.shot).slice(0, 5);
  document.getElementById("screens").innerHTML = withShots.map(card).join("");
}

function card(p) {
  return `<a class="card" href="${link(p)}"><div class="img"><img src="${shot(p)}" alt="${esc(p.name)} website" loading="lazy" width="960" height="600"></div>
    <div class="card-meta"><h3>${esc(p.name)}</h3><span>${esc(p.launchpad)} · ${money(p.raised)}</span></div></a>`;
}

function seq(projects) {
  const pads = Object.entries(projects.reduce((m, p) => ((m[p.launchpad] = (m[p.launchpad] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
  const ex = [...projects].sort((a, b) => b.knownAreas - a.knownAreas || b.evidence - a.evidence)[0];
  const raisedTotal = projects.reduce((s, p) => s + (p.raised ?? 0), 0);
  const raisedKnown = projects.filter((p) => p.raised !== null).length;
  document.getElementById("seq").innerHTML = `
  <article class="step"><div class="step-copy"><p class="step-no">01 / Discover</p><h2>Find them before the timeline does.</h2>
    <p>We pull every startup token from MetaDAO, Star, other launchpads and launches with no launchpad at all. New ones land on the board as soon as an editor checks them in.</p></div>
    <div class="step-demo"><div class="pads">${pads.map(([name, n]) => `<div class="pad"><span>${esc(name)}</span><span class="track"><span class="fill" style="width:${(n / projects.length) * 100}%;display:block"></span></span><span class="mono">${n} of ${projects.length}</span></div>`).join("")}</div></div></article>
  <article class="step"><div class="step-copy"><p class="step-no">02 / Understand</p><h2>Check the work, not the hype.</h2>
    <p>Five areas per startup, each scored by how much evidence exists. Here is ${esc(ex.name)}. Dashed bars are areas we couldn&rsquo;t check yet, and they never count as a pass.</p>
    <p style="margin-top:18px"><a href="${link(ex)}">Open the ${esc(ex.name)} file</a></p></div>
    <div class="step-demo">${coverage(ex)}</div></article>
  <article class="step"><div class="step-copy"><p class="step-no">03 / Fund</p><h2>Buy in, and share in the fund.</h2>
    <p>Swap straight into any startup with a pool. 30% of swap fees go to the People&rsquo;s fund, which pays back holders who keep holding.</p>
    <p style="margin-top:18px"><a href="${REAL}/fund">How the People&rsquo;s fund works</a></p></div>
    <div class="step-demo"><div class="fund-demo"><div><strong>${money(raisedTotal)}</strong><span>raised, across ${raisedKnown} of ${projects.length} startups</span></div><div><strong>30%</strong><span>of swap fees to the fund</span></div><div><strong>Monthly</strong><span>payouts to holders</span></div></div></div></article>`;
}

function coverage(p) {
  return `<div class="cov">${AREAS.map((a) => {
    const s = p.coverage?.[a];
    const unk = s === null || s === undefined;
    return `<div class="cov-row"><span>${AREA_LABEL[a]}</span><span class="cov-bar${unk ? " unk" : ""}" aria-hidden="true"><i class="${s >= 1 ? "on" : ""}"></i><i class="${s >= 2 ? "on" : ""}"></i></span><span class="cov-val">${unk ? "? Unknown" : `${s} of 2`}</span></div>`;
  }).join("")}</div>`;
}

function discover(projects) {
  const $ = (id) => document.getElementById(id);
  [...new Set(projects.map((p) => p.launchpad))].sort().forEach((pad) => $("pad").insertAdjacentHTML("beforeend", `<option>${esc(pad)}</option>`));
  $("q").value = param("q") ?? "";
  const render = () => {
    const list = filterSort(projects, { q: $("q").value, pad: $("pad").value, sort: $("sort").value });
    $("count").textContent = `${list.length} of ${projects.length}`;
    $("list").innerHTML = list.length
      ? list.map((p) => `<li><a href="${link(p)}">
        <span class="thumb">${p.shot ? `<img src="${shot(p)}" alt="" loading="lazy" width="960" height="600">` : ""}</span>
        <span><h3>${esc(p.name)}</h3><span class="sub">${p.ticker ? `$${esc(p.ticker)} · ` : ""}${esc(p.category ?? "")} · ${date(p.date)}</span></span>
        <span class="mono hide-sm">${money(p.raised)}</span>
        <span class="hide-sm">${esc(p.launchpad)}</span>
        <span class="flagcount hide-sm"><span class="r">&#10005; ${p.red}</span><span class="g">&#10003; ${p.green}</span><span class="u">? ${p.unknownFlags}</span></span>
        <span>${evBars(p)}</span></a></li>`).join("")
      : `<li class="empty">No startups match. Try a shorter search.</li>`;
  };
  ["q", "pad", "sort"].forEach((id) => $(id).addEventListener("input", render));
  render();
}

function project(projects) {
  const p = projects.find((x) => x.slug === param("slug")) ?? projects[0];
  document.title = `${p.name} · UpNComing`;
  const groups = [
    ["Red flags", "red", "yes", "&#10005;", "r"],
    ["Green flags", "green", "yes", "&#10003;", "g"],
    ["Notes", "info", "yes", "&bull;", "u"],
  ];
  const unknown = p.flags.filter((f) => f.state === "unknown" && f.color !== "info");
  const t = p.token;
  document.getElementById("project").innerHTML = `
  <section class="p-hero"><div>
    <p class="crumbs"><a href="discover.html">Discover</a> / ${esc(p.launchpad)}</p>
    <h1>${esc(p.name)}</h1>
    <p class="tick">${p.ticker ? `$${esc(p.ticker)}` : "No ticker yet"} · ${esc(p.category ?? "")}</p>
    ${p.website ? `<p style="margin-top:18px"><a href="${esc(p.website)}" rel="noopener">${esc(host(p.website))}</a>${p.x ? ` · <a href="https://x.com/${esc(p.x)}" rel="noopener">@${esc(p.x)}</a>` : ""}</p>` : ""}
  </div><div class="p-shot">${p.shot ? `<img src="${shot(p)}" alt="${esc(p.name)} website" width="960" height="600">` : `<div class="noimg">${esc(p.name)}</div>`}</div></section>
  <dl class="facts">
    <div><dt>Raised</dt><dd>${money(p.raised)}${p.raise?.source_url ? `<small><a href="${esc(p.raise.source_url)}">Source: ${esc(host(p.raise.source_url))}</a></small>` : ""}</dd></div>
    <div><dt>Liquidity</dt><dd>${money(t?.liquidity_usd)}${t?.source_url ? `<small><a href="${esc(t.source_url)}">Source: ${esc(host(t.source_url))}</a></small>` : ""}</dd></div>
    <div><dt>Valuation (FDV)</dt><dd>${money(t?.fdv_usd)}</dd></div>
    <div><dt>Flags checked</dt><dd>${p.checkedFlags} of ${p.totalFlags}<small>${p.unknownFlags} still unknown</small></dd></div>
  </dl>
  <div class="p-body">
    <section><h2>Evidence</h2>${coverage(p)}
      <h2 style="margin-top:48px">Flags</h2><div class="flags">
      ${groups.map(([title, color, state, icon, cls]) => {
        const items = p.flags.filter((f) => f.color === color && f.state === state);
        return `<div class="flag-group"><h3>${title} · ${items.length}</h3><ul>${items.length ? items.map((f) => `<li><i class="${cls}" aria-hidden="true">${icon}</i><div>${esc(f.title)}<small>${esc(f.detail ?? "")}</small></div></li>`).join("") : `<li><i aria-hidden="true"></i><div><small>None found.</small></div></li>`}</ul></div>`;
      }).join("")}
      <div class="flag-group"><h3>Unknown · ${unknown.length}</h3><ul>${unknown.map((f) => `<li><i class="u" aria-hidden="true">?</i><div>${esc(f.title)}<small>${esc(f.detail ?? "")}</small></div></li>`).join("")}</ul></div>
      </div></section>
    <aside class="side">
      <div class="buy"><h2>Buy ${p.ticker ? `$${esc(p.ticker)}` : esc(p.name)}</h2><p>Swap with Jupiter at the market price. A 1% fee applies, and 30% of it goes to the People&rsquo;s fund. This is not a recommendation.</p><a class="btn" href="${REAL}/p/${esc(p.slug)}">Open swap <span class="arr" aria-hidden="true">&rarr;</span></a></div>
      <div class="team"><h2>Team</h2><ul>${p.team.length ? p.team.map((m) => `<li><strong>${esc(m.name)}</strong>${m.role ? ` · ${esc(m.role)}` : ""}${m.x_handle ? ` · <a href="https://x.com/${esc(m.x_handle)}">@${esc(m.x_handle)}</a>` : ""}</li>`).join("") : `<li>? No named team found yet.</li>`}</ul></div>
    </aside>
  </div>`;
}

function menu() {
  const btn = document.querySelector(".menu-btn");
  btn?.addEventListener("click", () => {
    const open = document.getElementById("nav").classList.toggle("open");
    btn.setAttribute("aria-expanded", String(open));
  });
}

menu();
const page = document.body.dataset.page;
if (page !== "404") {
  loadProjects()
    .then((projects) => ({ home, discover, project })[page](projects))
    .catch((err) => {
      document.getElementById("main").insertAdjacentHTML("afterbegin", `<p class="frame empty" role="alert">Couldn't load the startups (${esc(err.message)}). Refresh to try again.</p>`);
    });
}
