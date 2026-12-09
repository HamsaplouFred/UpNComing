"""Founder handle lookups accept only accounts that point back to the project."""

from collectors.models import Project
from collectors.sources.founders import activity, points_to

P = Project(
    name="Umbra", x_handle="UmbraPrivacy", website_url="https://www.umbra.cash",
    github_owner="umbra-defi",
)  # fmt: skip


def test_a_namesake_never_matches():
    assert points_to(P, "Building @UmbraPrivacy")
    assert points_to(P, None, "https://umbra.cash/team")
    assert points_to(P, "ex github.com/umbra-defi")
    assert not points_to(P, "Umbra fan, painter, dad")  # the name alone is not proof


def test_github_activity_summary():
    ev = [
        {"type": "PushEvent", "repo": {"name": "a/x"}, "created_at": "2026-12-01T00:00:00Z"},
        {"type": "PushEvent", "repo": {"name": "a/x"}, "created_at": "2026-12-03T00:00:00Z"},
        {"type": "WatchEvent", "repo": {"name": "b/y"}, "created_at": "2026-11-01T00:00:00Z"},
    ]
    out = activity(ev)
    assert out["events"] == 3 and out["last_active"] == "2026-12-03T00:00:00Z"
    assert out["by_type"] == {"PushEvent": 2, "WatchEvent": 1}
    assert out["repos"][0] == {"name": "a/x", "events": 2}
    assert activity([])["last_active"] is None


def test_project_github_owner_found_only_when_the_profile_points_back():
    from collectors.sources.github import API, find_owner
    from tests.fakes import FakeHttp

    project = Project(name="Umbra", x_handle="UmbraPrivacy", website_url="https://www.umbra.cash")
    http = FakeHttp()
    http.add_get(f"{API}/search/users?q=Umbra&per_page=5", 200,
                 {"items": [{"login": "umbra-fan"}, {"login": "umbra-labs"}]})  # fmt: skip
    http.add_get(f"{API}/users/umbra-fan", 200, {"login": "umbra-fan", "bio": "Umbra fan"})
    http.add_get(
        f"{API}/users/umbra-labs", 200, {"login": "umbra-labs", "blog": "https://umbra.cash"}
    )
    get = lambda path: http.get(f"{API}{path}", raise_errors=False)  # noqa: E731
    assert find_owner(get, project) == "umbra-labs"
    assert find_owner(get, Project(name="Umbra", website_url="https://other.xyz")) is None
