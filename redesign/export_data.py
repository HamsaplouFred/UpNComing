"""Export the local receipts.db into redesign/shared/data.json for the static prototypes."""
import json, sqlite3, pathlib, re

ROOT = pathlib.Path(__file__).resolve().parent.parent
db = sqlite3.connect(ROOT / "receipts.db"); db.row_factory = sqlite3.Row
rules = json.loads(re.search(r"RULES[^=]*=\s*({.*?^});", (ROOT / "web/lib/rules.ts").read_text(), re.S | re.M).group(1))
tiles = set(json.loads((ROOT / "web/public/tiles/manifest.json").read_text()))

def one(sql, *a):
    r = db.execute(sql, a).fetchone()
    return dict(r) if r else None

out = []
for p in db.execute("""SELECT p.*, l.name AS launchpad FROM projects p JOIN launchpads l ON l.id=p.launchpad_id
                       WHERE p.status='active'"""):
    pid = p["id"]
    raise_ = one("SELECT status, cap_usd, committed_usd, raised_usd, oversubscription_x, participants, starts_at, ends_at, source_url FROM raises WHERE project_id=? ORDER BY COALESCE(ends_at, starts_at) DESC", pid)
    cov = one("SELECT scores_json FROM coverage_scores WHERE project_id=? ORDER BY computed_at DESC", pid)
    snap = one("SELECT price_usd, liquidity_usd, fdv_usd, holder_count, source_url FROM token_snapshots WHERE project_id=? ORDER BY ts DESC", pid)
    flags = [
        {"rule": f["rule_id"], "title": rules.get(f["rule_id"], {}).get("title", f["rule_id"]), "color": f["color"],
         "state": {1: "yes", 0: "no"}.get(f["triggered"], "unknown"), "detail": f["detail"]}
        for f in db.execute("SELECT * FROM flags WHERE project_id=? ORDER BY id", (pid,))
    ]
    team = [dict(r) for r in db.execute("""SELECT pe.display_name AS name, pp.role, pe.x_handle, pe.github_username
        FROM project_people pp JOIN people pe ON pe.id=pp.person_id WHERE pp.project_id=?""", (pid,))]
    scores = json.loads(cov["scores_json"]) if cov else {}
    scores.pop("version", None)
    out.append({
        "slug": p["slug"], "name": p["name"], "ticker": p["ticker"], "launchpad": p["launchpad"],
        "category": p["category"], "description": p["description"], "website": p["website_url"],
        "x": p["x_handle"], "github": p["github_owner"], "launchDate": p["launch_date"],
        "raise": raise_, "coverage": scores, "token": snap, "flags": flags, "team": team,
        "shot": p["slug"] in tiles,
    })
out.sort(key=lambda r: ((r["raise"] or {}).get("ends_at") or r["launchDate"] or ""), reverse=True)
(ROOT / "redesign/shared/data.json").write_text(json.dumps(out, indent=1, default=str))
print(len(out), "projects")
