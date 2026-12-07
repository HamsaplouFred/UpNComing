import { AREAS, AREA_LABEL, REAL, loadProjects, money, date, shot, esc, host, param, filterSort, reduced } from "../shared/lib.js";

const B = "../shared/brand/";
const link = (p) => `project.html?slug=${encodeURIComponent(p.slug)}`;
const LAYERS = {
  traction: ["Topsoil", "Are people using it? Users, revenue and activity we can see onchain or in public."],
  build: ["Clay", "Is there real code? Public repos, commits since launch, contributors, releases."],
  runway: ["Gravel", "How long can they last? Treasury and burn, labelled company-reported when it is."],
  market: ["Bedrock", "Can you trade it? Pools, liquidity and how many wallets hold it."],
  safety: ["The core", "Is the token itself safe? Mint and freeze authority and who controls them."],
};

const nuggets = (p) => {
  const label = p.knownAreas ? `${p.evidence} of ${p.knownAreas * 2} evidence points, ${5 - p.knownAreas} of 5 areas unknown` : "Not checked yet";
  return `<span class="nuggets" role="img" aria-label="${label}">${AREAS.map((a) => {
    const s = p.coverage?.[a];
    return `<i class="${s === null || s === undefined ? "u" : s ? `k${s}` : ""}"></i>`;
  }).join("")}<span aria-hidden="true">${p.knownAreas} of 5 checked</span></span>`;
};

function card(p) {
  return `<li class="card"><img class="peeker" src="${B}dig-peek.svg" alt="" width="74" height="74" aria-hidden="true">
    <a href="${link(p)}"><div class="img">${p.shot ? `<img class="shot" src="${shot(p)}" alt="${esc(p.name)} website" loading="lazy" width="960" height="600">` : `<div class="noimg">${esc(p.name)}</div>`}</div>
    <div class="card-body"><div class="card-row"><h3>${esc(p.name)}</h3>${p.ticker ? `<span class="tick">$${esc(p.ticker)}</span>` : ""}</div>
    <div class="meta"><span>${esc(p.launchpad)}</span><span>${money(p.raised)} raised</span><span>${date(p.date)}</span></div>${nuggets(p)}</div></a></li>`;
}

const meter = (s) => {
  const unk = s === null || s === undefined;
  return `<span class="dig-meter${unk ? " unk" : ""}"><i class="${s >= 1 ? "on" : ""}" aria-hidden="true"></i><i class="${s >= 2 ? "on" : ""}" aria-hidden="true"></i><span>${unk ? "? Unknown" : `${s} of 2`}</span></span>`;
};

function home(projects) {
  const sorted = filterSort(projects, {});
  document.getElementById("browse").textContent = `Dig through all ${projects.length}`;
  const pads = new Set(projects.map((p) => p.launchpad)).size;
  const checked = projects.reduce((s, p) => s + p.checkedFlags, 0);
  const total = projects.reduce((s, p) => s + p.totalFlags, 0);
  document.getElementById("counter").innerHTML =
    `<span><strong>${projects.length}</strong>startups</span><span><strong>${pads}</strong>launchpads</span><span><strong>${checked} of ${total}</strong>checks done</span>`;
  document.getElementById("finds").innerHTML = sorted.filter((p) => p.shot).slice(0, 6).map(card).join("");

  const ex = [...projects].sort((a, b) => b.knownAreas - a.knownAreas || b.evidence - a.evidence)[0];
  document.getElementById("strata").innerHTML = AREAS.map((a, i) => `<div class="layer"><div class="frame">
      <div><span class="depth">Layer ${i + 1} · ${LAYERS[a][0]}</span><h3>${AREA_LABEL[a]}</h3></div>
      <div><p class="why">${LAYERS[a][1]}</p>${meter(ex.coverage?.[a])}</div></div></div>`).join("") +
    `<div class="frame" style="padding:20px 0 0;font:500 13px/1.5 var(--mono)">Example readings from <a href="${link(ex)}">${esc(ex.name)}</a>. Dashed means not checked yet, never a pass.</div>`;

  const raisedTotal = projects.reduce((s, p) => s + (p.raised ?? 0), 0);
  const raisedKnown = projects.filter((p) => p.raised !== null).length;
  document.getElementById("stickers").innerHTML =
    `<div class="sticker"><strong>30%</strong>of swap fees go to the fund</div><div class="sticker"><strong>Monthly</strong>payouts to holders</div><div class="sticker"><strong>${money(raisedTotal)}</strong>raised across ${raisedKnown} of ${projects.length} startups we track</div>`;

  // Signature: tap Dig, he ducks into the hole and pops up holding a random find.
  const dig = document.getElementById("dig");
  const bubble = document.getElementById("bubble");
  const pool = sorted.filter((p) => p.shot);
  dig.addEventListener("click", () => {
    const p = pool[(Math.random() * pool.length) | 0];
    const show = () => {
      dig.classList.remove("ducked");
      dig.classList.add("is-found");
      bubble.innerHTML = `Found one! <a href="${link(p)}">${esc(p.name)}</a>, ${esc(p.launchpad)}`;
      bubble.classList.add("on");
    };
    if (reduced()) return show();
    bubble.classList.remove("on");
    dig.classList.add("ducked");
    setTimeout(show, 380);
  });
  bubble.innerHTML = "Tap me and I&rsquo;ll dig one up.";
  setTimeout(() => bubble.classList.add("on"), reduced() ? 0 : 900);
}

function discover(projects) {
  const $ = (id) => document.getElementById(id);
  let pad = "all";
  const pads = ["all", ...new Set(projects.map((p) => p.launchpad))];
  $("q").value = param("q") ?? "";
  const render = () => {
    $("pads").innerHTML = pads.map((x) => `<button type="button" class="chip" data-pad="${esc(x)}" aria-pressed="${x === pad}">${x === "all" ? "All" : esc(x)}</button>`).join("");
    const list = filterSort(projects, { q: $("q").value, pad, sort: $("sort").value });
    $("count").textContent = `${list.length} of ${projects.length}`;
    $("list").innerHTML = list.length
      ? list.map(card).join("")
      : `<li class="empty"><img src="${B}dig-peek.svg" alt="" width="140" height="140">Nothing here. Try a shorter search.</li>`;
  };
  $("pads").addEventListener("click", (e) => {
    const b = e.target.closest("[data-pad]");
    if (!b) return;
    pad = b.dataset.pad;
    render();
    $("pads").querySelector(`[data-pad="${CSS.escape(pad)}"]`)?.focus();
  });
  ["q", "sort"].forEach((id) => $(id).addEventListener("input", render));
  render();
}

function project(projects) {
  const p = projects.find((x) => x.slug === param("slug")) ?? projects[0];
  document.title = `${p.name} · UpNComing`;
  const t = p.token;
  const group = (cls, icon, title, items) =>
    `<div class="flag-group ${cls}"><h3><b aria-hidden="true">${icon}</b>${title} · ${items.length}</h3><ul>${items.length ? items.map((f) => `<li>${esc(f.title)}<small>${esc(f.detail ?? "")}</small></li>`).join("") : `<li><small>None found.</small></li>`}</ul></div>`;
  const by = (color, state) => p.flags.filter((f) => f.color === color && f.state === state);
  document.getElementById("project").innerHTML = `
  <section class="p-hero"><div>
    <p class="crumbs"><a href="discover.html">Discover</a> / ${esc(p.launchpad)}</p>
    <h1>${esc(p.name)}</h1>
    ${p.ticker ? `<span class="tick">$${esc(p.ticker)}</span>` : ""}
    <p style="margin-top:18px">${esc(p.category ?? "")}${p.website ? ` · <a href="${esc(p.website)}" rel="noopener">${esc(host(p.website))}</a>` : ""}${p.x ? ` · <a href="https://x.com/${esc(p.x)}" rel="noopener">@${esc(p.x)}</a>` : ""}</p>
  </div><div class="p-shot">${p.shot ? `<img src="${shot(p)}" alt="${esc(p.name)} website" width="960" height="600">` : `<div class="noimg">${esc(p.name)}</div>`}</div></section>
  <dl class="facts">
    <div class="fact"><dt>Raised</dt><dd>${money(p.raised)}</dd>${p.raise?.source_url ? `<small><a href="${esc(p.raise.source_url)}">Source: ${esc(host(p.raise.source_url))}</a></small>` : ""}</div>
    <div class="fact"><dt>Liquidity</dt><dd>${money(t?.liquidity_usd)}</dd>${t?.source_url ? `<small><a href="${esc(t.source_url)}">Source: ${esc(host(t.source_url))}</a></small>` : ""}</div>
    <div class="fact"><dt>Valuation (FDV)</dt><dd>${money(t?.fdv_usd)}</dd></div>
    <div class="fact"><dt>Checks done</dt><dd>${p.checkedFlags} of ${p.totalFlags}</dd><small>${p.unknownFlags} still unknown</small></div>
  </dl>
  <div class="p-body"><div>
    <section class="panel"><h2>What Dig found</h2>${AREAS.map((a) => `<div class="cov-row"><strong>${AREA_LABEL[a]}</strong>${meter(p.coverage?.[a])}<span class="cov-val"></span></div>`).join("")}</section>
    <section class="panel"><h2>Flags</h2>
      ${group("red", "&#10005;", "Red flags", by("red", "yes"))}
      ${group("green", "&#10003;", "Green flags", by("green", "yes"))}
      ${group("note", "&bull;", "Notes", by("info", "yes"))}
      ${group("unk", "?", "Unknown", p.flags.filter((f) => f.state === "unknown" && f.color !== "info"))}
    </section></div>
    <aside><div class="buy"><h2>Buy ${p.ticker ? `$${esc(p.ticker)}` : esc(p.name)}</h2><p>Swap with Jupiter at the market price. A 1% fee applies and 30% of it goes to the People&rsquo;s fund. Dig doesn&rsquo;t recommend buys.</p><a class="btn" href="${REAL}/p/${esc(p.slug)}">Open swap</a></div>
    <section class="panel team" style="margin-top:28px"><h2>Team</h2><ul>${p.team.length ? p.team.map((m) => `<li><strong>${esc(m.name)}</strong>${m.role ? ` · ${esc(m.role)}` : ""}${m.x_handle ? ` · <a href="https://x.com/${esc(m.x_handle)}">@${esc(m.x_handle)}</a>` : ""}</li>`).join("") : `<li>? No named team found yet.</li>`}</ul></section></aside>
  </div>`;
}

const btn = document.querySelector(".menu-btn");
btn?.addEventListener("click", () => btn.setAttribute("aria-expanded", String(document.getElementById("nav").classList.toggle("open"))));

const page = document.body.dataset.page;
if (page !== "404") {
  loadProjects()
    .then((projects) => ({ home, discover, project })[page](projects))
    .catch((err) => document.getElementById("main").insertAdjacentHTML("afterbegin", `<p class="frame empty" role="alert">Dig couldn't load the startups (${esc(err.message)}). Refresh to try again.</p>`));
}
