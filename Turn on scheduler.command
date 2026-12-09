#!/bin/zsh
# Double-click, paste the fine-grained GitHub token, press Enter. Deploys the scheduler worker that
# starts the market (hourly) and X (3-hourly) jobs on time, and stores the token in it.
cd "$(dirname "$0")/scheduler" || exit 1
done_msg() { echo; read -k1 "?$1 Press any key to close."; exit "${2:-0}"; }

read -rs "token?Paste the GitHub token (it won't show) and press Enter: "
echo
token=${token//[[:space:]]/}
[[ $token == github_pat_* ]] || done_msg "That isn't a fine-grained token (they start with github_pat_)." 1

# Check the token can start a workflow (what the scheduler does) by starting the harmless freshness check.
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H @<(printf 'Authorization: Bearer %s\n' "$token") \
  -d '{"ref":"main"}' https://api.github.com/repos/HamsaplouFred/UpNComing/actions/workflows/freshness.yml/dispatches)
[[ $code == 204 ]] || done_msg "GitHub refused the token ($code). Give it the UpNComing repo with Actions: Read and write." 1

bunx wrangler deploy || done_msg "Deploy failed (see above). If it asks you to log in, run: bunx wrangler login" 1
printf '%s' "$token" | bunx wrangler secret put GITHUB_TOKEN || done_msg "Saving the token failed (see above)." 1
done_msg "Done: the market job now starts every hour and the X job every 3 hours."
