#!/bin/sh
# After a deploy: load every page in the sitemap plus the health check, fail on an error page or on
# leaked raw dates ("GMT+0000", "Invalid Date") - the Postgres-only bugs CI (SQLite) can't catch.
BASE=${SITE_URL:-https://upncoming.xyz}
urls=$(curl -fsS "$BASE/sitemap.xml" | grep -o '<loc>[^<]*' | sed 's/<loc>//') || { echo "smoke: sitemap unreachable"; exit 1; }
fail=0
for u in $urls "$BASE/api/health" "$BASE/market" "$BASE/changes" "$BASE/survival" "$BASE/coverage"; do
  body=$(curl -sS -w '\n%{http_code}' "$u")
  code=$(printf '%s' "$body" | tail -n 1)
  if [ "$code" != 200 ]; then echo "smoke: $code $u"; fail=1
  elif printf '%s' "$body" | grep -q 'GMT+0000\|Invalid Date'; then echo "smoke: raw date on $u"; fail=1; fi
done
[ $fail = 0 ] && echo "smoke: all $(echo "$urls" | wc -l | tr -d ' ') sitemap pages OK" || exit 1
