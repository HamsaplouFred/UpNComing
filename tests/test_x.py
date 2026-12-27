"""X via Xquik, offline: feed scan, mentions, stats, AI triage, leads and cost guards."""

from datetime import UTC, datetime, timedelta
from urllib.parse import urlparse

import pytest
from sqlalchemy import select

from collectors import ops
from collectors.ai.triage import triage_posts
from collectors.config import Settings, get_settings
from collectors.leads import build_leads
from collectors.models import Evidence, Lead, Post, Project
from collectors.run import run
from collectors.seed import load_seeds
from collectors.sources.x import match_project, names_project, project_query
from tests.conftest import SEEDS
from tests.fakes import FakeHttp

NOW = datetime.now(UTC)
LABELS = {  # word in post -> (topic, sentiment, tickers, signal)
    "shipping": ("product", "positive", [], True),
    "rug": ("scam_claim", "negative", [], True),
    "raise": ("upcoming_raise", "neutral", ["UMBRA"], True),
    "wild": ("other", "neutral", [], False),
}


def label(text):
    topic, sentiment, tickers, signal = next(v for k, v in LABELS.items() if k in text)
    return {
        "topic": topic,
        "sentiment": sentiment,
        "projects": [],
        "tickers": tickers,
        "signal": signal,
        "note": text[:40],
    }


def tweet(tid, text, handle="fan", followers=500, age_days=900, likes=10):
    return {
        "id": str(tid),
        "text": text,
        "createdAt": (NOW - timedelta(hours=1)).isoformat(),
        "likeCount": likes,
        "retweetCount": 1,
        "replyCount": 0,
        "quoteCount": 0,
        "viewCount": 1000,
        "author": {
            "username": handle,
            "name": handle.title(),
            "followers": followers,
            "createdAt": (NOW - timedelta(days=age_days)).isoformat(),
            "isAutomated": False,
        },
    }


@pytest.fixture
def seeded(session, monkeypatch):
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    umbra = session.scalar(select(Project).where(Project.slug == "umbra"))
    umbra.x_handle, umbra.ticker = "UmbraPrivacy", "UMBRA"
    session.commit()
    monkeypatch.setenv("XQUIK_API_KEY", "xq_test")
    get_settings.cache_clear()
    yield session
    get_settings.cache_clear()


def as_row(t):
    """A search-shaped tweet as an Xquik extraction result row."""
    a = t["author"]
    return {
        "tweetId": t["id"], "tweetText": t["text"], "tweetCreatedAt": t["createdAt"],
        "xUsername": a["username"], "xDisplayName": a["name"], "xFollowersCount": a["followers"],
        "xVerified": False,
        "enrichmentData": {
            "user": {"accountCreatedAt": a["createdAt"]},
            "tweet": {k: t[k] for k in ("likeCount", "retweetCount", "replyCount", "quoteCount",
                                        "viewCount")},
        },
    }  # fmt: skip


def xquik(project_tweets, feed_tweets, job_status="completed"):
    """Fake Xquik: profiles, and search jobs that finish on the first poll. `seen` lists each
    search as {"q": query, "sinceId": ...}."""
    http = FakeHttp(unknown_get_status=404)
    seen: list[dict] = []
    jobs: dict[str, list] = {}

    def profiles(url, _):
        return {
            "users": [{"username": "UmbraPrivacy", "followers": 12345, "createdAt": "2024-01-01"}]
        }

    def extractions(url, body):
        if body is not None:  # POST: start a job
            q, since = body["searchQuery"], body.get("sinceId")
            seen.append({"q": q, **({"sinceId": since} if since else {})})
            if "UmbraPrivacy" in q:
                hits = [t for t in project_tweets if int(t["id"]) > int(since or 0)]
            else:
                hits = feed_tweets if q == "metadao" and not since else []
            jobs[str(len(jobs))] = hits
            return {"id": str(len(jobs) - 1), "status": "running"}
        path = urlparse(url).path.rstrip("/")
        if path.endswith("/extractions"):
            return {"extractions": []}
        job = path.rsplit("/", 1)[-1]
        return {"job": {"status": job_status, "completionReason": "test"},
                "results": [as_row(t) for t in jobs[job]], "hasMore": False}  # fmt: skip

    http.route("https://xquik.com/api/v1/x/users/batch", profiles)
    http.route("https://xquik.com/api/v1/extractions", extractions)
    return http, seen


def test_query_needs_context_for_names_and_skips_one_word_names():
    p = Project(
        name="Jurassic Finance", ticker="RAWR", x_handle="JurassicFi",
        website_url="https://jurassic.finance/",
    )  # fmt: skip
    q = project_query(p)
    assert q.startswith('(@JurassicFi OR "jurassic.finance" OR ') and q.endswith(
        " -from:JurassicFi"
    )
    assert '("Jurassic Finance" (solana OR' in q
    over = project_query(Project(name="Over", website_url="https://over.computer/"))
    assert over == '"over.computer"'  # "Over" next to "raise" found wage and penguin posts
    kho = project_query(Project(name="KHO", ticker="KHO", website_url="https://google.com"))
    assert "google.com" not in kho and kho.startswith("($KHO (solana")


def test_project_search_hits_must_name_the_project():
    over = Project(name="Over", website_url="https://over.computer/")
    assert not names_project("someone gave her a raise OVER me", over)
    assert not names_project("Proof Miner contest is over. 4 SOL paid on-chain", over)
    assert names_project("trying https://over.computer today", over)
    assert not names_project("takeover.computer is live", over)
    kho = Project(name="KHO", ticker="KHO", website_url="https://google.com")
    for spam in (
        "Rt deal QUEERI January Star Born Vote for #SEONGHYEON https://t.co/x",
        "Sou professora de Geografia https://t.co/0fGqrwU25i",
        "Car Fire Shandon https://google.com/maps/place/35.73931,-120.271206",
    ):
        assert not names_project(spam, kho)
    assert names_project("$KHO presale on solana", kho)
    # a presale roundup on other chains names the launchpad in passing, not the MetaDAO project
    metadao = Project(name="MetaDAO", ticker="META")
    roundup = (
        "four top rated presales are live: XPAY @xpayllc on base network, live on sonar by echo. "
        "TOWNSQUARE live on legion. Gardenly closes today, commit on MetaDAO"
    )
    assert not names_project(roundup, metadao)
    umbra = Project(name="Umbra", ticker="UMBRA", x_handle="UmbraPrivacy")
    assert names_project("aping $UMBRA", umbra) and names_project("gm @umbraprivacy", umbra)
    assert not names_project("umbra raise is a word", umbra)
    from collectors.models import Person

    assert names_project("cc @ada_builds", umbra, [Person(x_handle="ada_builds")])
    jurassic = Project(name="Jurassic Finance")
    assert names_project("Jurassic Finance raise opens", jurassic)
    assert not names_project("Jurassic Finance is a fun name", jurassic)


def test_loose_search_results_are_not_linked_and_launchpad_names_do_not_link(seeded):
    """A loose search hit that doesn't name the project is dropped, and a triaged mention of a
    one-word launchpad name ("MetaDAO") doesn't link a post to the MetaDAO project."""
    from collectors.ai.triage import link_by_mentions

    roundup = tweet(103, "presales live on base and sonar by echo, commit on MetaDAO @UmbraFan")
    http, _ = xquik([tweet(101, "@UmbraPrivacy shipping fast"), roundup], [])
    ops.social(seeded, http=http, classify=lambda items: {})
    stored = {p.external_id: p.project_id for p in seeded.scalars(select(Post))}
    assert "103" not in stored and stored["101"] is not None
    umbra = seeded.scalar(select(Project).where(Project.slug == "umbra"))
    seeded.add(
        Project(slug="metadao", name="MetaDAO", ticker="META", launchpad_id=umbra.launchpad_id)
    )
    _post(seeded, 9, "commit on MetaDAO", "b", {"tickers": [], "projects": ["MetaDAO"]})
    seeded.flush()
    post = seeded.scalar(select(Post).where(Post.external_id == "9"))
    assert link_by_mentions(seeded, [post]) == 0 and post.project_id is None


def test_feed_posts_link_to_projects():
    p = Project(id=7, name="Umbra", ticker="UMBRA", x_handle="UmbraPrivacy", mint_address="Mint111")
    assert match_project("gm @umbraprivacy", [p]) == 7
    assert match_project("aping $UMBRA", [p]) == 7
    assert match_project("umbra is a word", [p]) is None


def test_social_run_stores_posts_stats_and_only_pays_for_new_posts(seeded):
    project_tweets = [
        tweet(101, "@UmbraPrivacy shipping fast", likes=50),
        tweet(102, "umbra looks like a rug @UmbraPrivacy", handle="newbie", age_days=10),
    ]
    feed = [tweet(201, "metadao raise for $UMBRA tomorrow"), tweet(202, "metadao is wild")]
    http, seen = xquik(project_tweets, feed)

    def classify(items):
        return {i["id"]: label(i["post"]) for i in items}

    assert ops.social(seeded, http=http, classify=classify) == []
    umbra = seeded.scalar(select(Project).where(Project.slug == "umbra"))
    posts = seeded.scalars(select(Post).order_by(Post.external_id)).all()
    assert [(p.external_id, p.project_id) for p in posts] == [
        ("101", umbra.id),
        ("102", umbra.id),
        ("201", umbra.id),
        ("202", None),
    ]
    # feed posts are triaged before the project search runs; project posts on the next run
    assert {p.external_id: p.topic for p in posts} == {
        "101": None,
        "102": None,
        "201": "upcoming_raise",
        "202": "other",
    }
    rows = seeded.scalars(
        select(Evidence).where(Evidence.collector == "x", Evidence.project_id == umbra.id)
    )
    ev = {e.key: e.value_json for e in rows}
    assert ev["social.x_profile"]["followers"] == 12300
    chatter = ev["social.x_chatter"]
    assert (chatter["posts"], chatter["accounts"], chatter["from_new_accounts"]) == (3, 2, 1)
    assert chatter["top_posts"][0]["url"] == "https://x.com/fan/status/101"

    seen.clear()
    ops.social(seeded, http=http, classify=classify)
    searches = [s for s in seen if "q" in s]
    assert all("sinceId" in s for s in searches if "UmbraPrivacy" in s["q"])
    assert next(s for s in searches if "UmbraPrivacy" in s["q"])["sinceId"] == "102"
    assert seeded.scalar(select(Post).where(Post.external_id == "101")) is not None
    assert len(seeded.scalars(select(Post)).all()) == 4  # nothing new, nothing duplicated
    assert {p.external_id: p.sentiment for p in seeded.scalars(select(Post))} == {
        "101": "positive",
        "102": "negative",
        "201": "neutral",
        "202": "neutral",
    }
    rows = seeded.scalars(
        select(Evidence)
        .where(Evidence.key == "social.x_chatter", Evidence.project_id == umbra.id)
        .order_by(Evidence.id.desc())
    )
    latest = next(iter(rows)).value_json
    assert sorted(s["topic"] for s in latest["signals"]) == [
        "product",
        "scam_claim",
        "upcoming_raise",
    ]
    assert latest["topics"] == {"product": 1, "scam_claim": 1, "upcoming_raise": 1}


def test_failed_searches_are_reported_and_a_dead_feed_skips_project_searches(seeded):
    http, seen = xquik([], [], job_status="failed")
    failures = ops.social(seeded, http=http)
    assert failures == [failures[0]] and "every feed search failed" in failures[0]
    assert not any("UmbraPrivacy" in s["q"] for s in seen)  # project searches skipped

    results = run(seeded, ["x"], None, http=http)
    assert results["x"]["umbra"].startswith("error:XquikError: search: failed: job failed")


def test_one_failed_feed_search_does_not_fail_the_job_and_the_rest_are_kept(seeded, monkeypatch):
    http, _ = xquik([], [tweet(201, "metadao is wild")])
    real_poll = __import__("collectors.sources.x", fromlist=["_poll"])._poll

    def poll(http_, key, job):
        return ("failed: job failed (busy)", []) if job == "1" else real_poll(http_, key, job)

    monkeypatch.setattr("collectors.sources.x._poll", poll)
    failures = ops.social(seeded, http=http)
    assert failures == []  # one busy search job is noise, not a broken feed
    assert seeded.scalar(select(Post).where(Post.external_id == "201")) is not None


def test_most_feed_searches_failing_still_fails_the_job(seeded, monkeypatch):
    http, _ = xquik([], [tweet(202, "metadao again")])
    real_poll = __import__("collectors.sources.x", fromlist=["_poll"])._poll

    def poll(http_, key, job):
        return ("failed: job failed (busy)", []) if job == "1" else real_poll(http_, key, job)

    monkeypatch.setattr("collectors.sources.x._poll", poll)
    monkeypatch.setattr("collectors.sources.x.FEED_FAIL_SHARE", 0.0)  # any failure is "most"
    failures = ops.social(seeded, http=http)
    assert len(failures) == 1 and "feed searches failed" in failures[0]
    assert seeded.scalar(select(Post).where(Post.external_id == "202")) is not None  # kept


def test_no_key_means_no_calls(session, monkeypatch):
    monkeypatch.delenv("XQUIK_API_KEY", raising=False)
    get_settings.cache_clear()
    http = FakeHttp()
    assert ops.social(session, http=http) == []
    assert http.calls == []
    load_seeds(session, SEEDS / "projects.yaml", SEEDS / "star_test_cases.yaml")
    status = run(session, ["x"], ["umbra"], http=http, settings=Settings(xquik_api_key=None))
    assert status["x"]["umbra"].startswith("skipped:no XQUIK_API_KEY")


def test_triage_ignores_unknown_labels(seeded):
    umbra = seeded.scalar(select(Project).where(Project.slug == "umbra"))
    seeded.add(
        Post(
            source="x",
            external_id="1",
            project_id=umbra.id,
            matched_by="project",
            url="u",
            text="hm",
            posted_at=NOW,
            author_handle="a",
        )
    )
    seeded.commit()
    bad = {
        "topic": "moon",
        "sentiment": "bullish",
        "projects": [],
        "tickers": [],
        "signal": True,
        "note": "",
    }
    assert triage_posts(seeded, lambda items: {items[0]["id"]: bad}, "m", 10) == 0


def _post(session, pid, text, handle, mentions, signal=False, project_id=None, followers=1000):
    session.add(
        Post(
            source="x",
            external_id=str(pid),
            project_id=project_id,
            matched_by="feed:q",
            url=f"https://x.com/{handle}/status/{pid}",
            text=text,
            posted_at=NOW - timedelta(hours=pid),
            author_handle=handle,
            author_followers=followers,
            topic="upcoming_raise",
            sentiment="neutral",
            mentions=mentions,
            signal=signal,
        )
    )


def test_leads_need_two_accounts_or_a_signal_and_skip_tracked(seeded):
    _post(seeded, 1, "$NEWCO raise next week", "a", {"projects": ["NewCo"], "tickers": ["NEWCO"]})
    _post(seeded, 2, "$NEWCO looks good", "b", {"projects": [], "tickers": ["NEWCO"]})
    _post(seeded, 3, "lonely mention", "c", {"projects": ["Solo"], "tickers": []})
    _post(
        seeded,
        4,
        "Quiet Labs raising on Star",
        "d",
        {"projects": ["Quiet Labs"], "tickers": []},
        signal=True,
    )
    _post(seeded, 5, "$UMBRA again", "e", {"projects": [], "tickers": ["UMBRA"]})  # tracked
    _post(seeded, 6, "$SOL pump", "f", {"projects": [], "tickers": ["SOL"]})
    _post(seeded, 7, "$SOL pump", "g", {"projects": [], "tickers": ["SOL"]})
    seeded.commit()
    assert build_leads(seeded, NOW) == 2
    leads = {lead.key: lead for lead in seeded.scalars(select(Lead))}
    assert set(leads) == {"$NEWCO", "name:quiet labs"}
    assert (leads["$NEWCO"].posts, leads["$NEWCO"].accounts, leads["$NEWCO"].names) == (
        2,
        2,
        ["NewCo"],
    )
    assert leads["name:quiet labs"].signals == 1


def test_alpha_accounts_are_followed_and_long_queries_keep_their_since_id(seeded):
    from collectors.sources.x import alpha_accounts, scan_feeds

    umbra = seeded.scalar(select(Project).where(Project.slug == "umbra"))
    for i in (1, 2):
        _post(seeded, i, "umbra", "kol", {}, project_id=umbra.id, followers=90000)
    _post(seeded, 3, "umbra", "UmbraPrivacy", {}, project_id=umbra.id)  # the project itself
    _post(seeded, 4, "umbra", "UmbraPrivacy", {}, project_id=umbra.id)
    seeded.commit()
    assert alpha_accounts(seeded, NOW) == ["kol"]
    http, seen = xquik([], [tweet(301, "metadao is wild")])
    scan_feeds(seeded, http, "k")
    assert any(s["q"] == "from:kol" for s in seen)
    seen.clear()
    scan_feeds(seeded, http, "k")
    assert all("sinceId" in s for s in seen if s["q"] == "metadao")


def test_founders_posts_are_followed_and_their_account_recorded(seeded):
    from collectors.models import Person, ProjectPerson
    from collectors.sources.x import founder_handles, scan_feeds

    umbra = seeded.scalar(select(Project).where(Project.slug == "umbra"))
    founder = Person(display_name="Ada", x_handle="ada_builds")
    seeded.add(founder)
    seeded.flush()
    seeded.add(
        ProjectPerson(
            project_id=umbra.id, person_id=founder.id, role="Founder", source_url="https://x"
        )
    )
    seeded.commit()
    assert "ada_builds" in founder_handles(seeded)

    http, _ = xquik([], [])
    asked = []

    def timelines(url, _):
        asked.append(url)
        return {"tweets": [tweet(901, "spent the weekend on ZK proofs", handle="ada_builds")]}

    http.route("https://xquik.com/api/v1/x/users/batch/tweets", timelines)
    scan_feeds(seeded, http, "k")
    assert "ada_builds" in asked[0]
    post = seeded.scalar(select(Post).where(Post.external_id == "901"))
    assert post.matched_by == "founder:ada_builds" and post.project_id is None  # names no project

    def handler(url, _):
        if "/users/batch" in url:
            return {
                "users": [
                    {
                        "username": "ada_builds",
                        "followers": 4321,
                        "createdAt": "2019-05-01",
                        "description": "ex-Phantom",
                    }
                ]
            }
        return {"tweets": []}

    http.route("https://xquik.com/api/v1/x/", handler)
    ops.social(seeded, http=http, classify=lambda items: {})
    ev = seeded.scalar(select(Evidence).where(Evidence.key == "team.x_account:ada_builds"))
    assert (
        ev.kind == "claim" and ev.person_id == founder.id and ev.value_json["bio"] == "ex-Phantom"
    )


def test_no_database_transaction_is_held_while_xquik_jobs_run(seeded, monkeypatch):
    import collectors.sources.x as x

    http, _ = xquik([], [])
    real = x.search_many

    def check(*args):
        assert not seeded.in_transaction(), "Neon kills transactions left idle during the wait"
        return real(*args)

    monkeypatch.setattr(x, "search_many", check)
    assert ops.social(seeded, http=http) == []


def test_a_roundup_post_alone_makes_no_leads(seeded):
    names = ["Morpho", "Injective", "Aerodrome", "Feel", "Kor"]
    _post(seeded, 1, "ecosystem roundup", "a", {"tickers": [], "projects": names}, signal=True)
    _post(seeded, 2, "Orbit raise opens Tuesday", "b", {"tickers": [], "projects": ["Orbit"]},
          signal=True)  # fmt: skip
    seeded.commit()
    build_leads(seeded)
    assert [lead.label for lead in seeded.scalars(select(Lead))] == ["Orbit"]


def test_project_query_names_the_team():
    from collectors.models import Person

    p = Project(name="Umbra", x_handle="UmbraPrivacy")
    team = [
        Person(display_name="Ada Lovelace", x_handle="ada_builds"),
        Person(display_name="kru", x_handle=None),  # a nickname: too loose to search
        Person(display_name="Anon Dev", is_anonymous=True),
    ]
    q = project_query(p, team)
    assert "@ada_builds" in q and '("Ada Lovelace" (@UmbraPrivacy))' in q
    assert '"kru"' not in q and "Anon Dev" not in q


def test_github_username_read_from_an_x_profile():
    from collectors.sources.x import github_from_profile

    assert github_from_profile({"description": "at github.com/ada-l, ex-Phantom"}) == "ada-l"
    links = {"contactInfo": {"links": [{"url": "https://github.com/AdaL"}]}}
    assert github_from_profile(links) == "AdaL"
    assert github_from_profile({"description": "github.com/sponsors/x"}) is None
    assert github_from_profile({"description": "no links"}) is None


def test_query_key_normalises_xquik_bounds_and_outer_parens():
    from collectors.sources.x import _query_key

    assert _query_key("metadao since_id:2136844437817053627") == "metadao"
    assert (
        _query_key('("decision market" OR "decision markets") since_id:123')
        == '"decision market" OR "decision markets"'
    )
    assert (
        _query_key("(ICO OR presale) (solana OR $SOL) since_id:123")
        == "(ICO OR presale) (solana OR $SOL)"
    )
    assert _query_key("((@UmbraPrivacy OR umbra.cash) -from:UmbraPrivacy) within_time:7d") == (
        "(@UmbraPrivacy OR umbra.cash) -from:UmbraPrivacy"
    )


def test_social_harvests_completed_and_resumes_running_xquik_jobs(seeded, monkeypatch):
    import collectors.sources.x as x

    monkeypatch.setattr(x, "JOB_WAIT_S", 0.0)
    monkeypatch.setattr(x, "POLL_GAP_S", 0.0)
    http = FakeHttp(unknown_get_status=404)
    started: list[str] = []
    harvested = tweet(501, "metadao raise for $UMBRA")
    resumed = tweet(502, "futarchy vote on $UMBRA")
    recent_iso = NOW.isoformat()

    def extractions(url, body):
        if body is not None:
            started.append(body["searchQuery"])
            return {"id": f"new-{len(started)}", "status": "running"}
        path = urlparse(url).path.rstrip("/")
        if path.endswith("/extractions"):
            return {
                "extractions": [
                    {
                        "id": "prev-done",
                        "toolType": "tweet_search_extractor",
                        "status": "completed",
                        "totalResults": 1,
                        "createdAt": recent_iso,
                        "completedAt": recent_iso,
                    },
                    {
                        "id": "prev-run",
                        "toolType": "tweet_search_extractor",
                        "status": "running",
                        "totalResults": 0,
                        "createdAt": recent_iso,
                    },
                ]
            }
        jid = path.rsplit("/", 1)[-1]
        if jid == "prev-done":
            return {
                "job": {
                    "status": "completed",
                    "completedAt": recent_iso,
                    "searchQuery": "metadao since_id:100",
                },
                "results": [as_row(harvested)],
                "hasMore": False,
            }
        if jid == "prev-run":
            if "limit=1&" in url:
                return {"job": {"status": "running", "searchQuery": "futarchy since_id:100"}}
            return {
                "job": {"status": "completed", "searchQuery": "futarchy since_id:100"},
                "results": [as_row(resumed)],
                "hasMore": False,
            }
        return {"job": {"status": "running"}, "results": [], "hasMore": False}

    http.route(
        "https://xquik.com/api/v1/x/users/batch",
        lambda u, _: {"users": [{"username": "UmbraPrivacy", "followers": 12000}]},
    )
    http.route("https://xquik.com/api/v1/extractions", extractions)

    failures = ops.social(seeded, http=http, classify=lambda items: {})
    assert failures == []
    assert "metadao" not in started and "futarchy" not in started
    ids = {p.external_id for p in seeded.scalars(select(Post))}
    assert {"501", "502"} <= ids
    # Project X profiles still got updated even while other keyword searches stayed queued.
    umbra = seeded.scalar(select(Project).where(Project.slug == "umbra"))
    prof = seeded.scalar(
        select(Evidence).where(Evidence.project_id == umbra.id, Evidence.key == "social.x_profile")
    )
    assert prof is not None and prof.value_json["followers"] == 12000
