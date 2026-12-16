from collectors.monid import refused_url


def test_refuses_no_automation_hosts_anywhere_in_input():
    assert refused_url({"startUrls": [{"url": "https://app.metadao.fi/projects"}]})
    assert refused_url({"q": "see https://star.fun/x"})
    assert refused_url({"url": "https://example.com", "q": "metadao.fi raise"}) is None
