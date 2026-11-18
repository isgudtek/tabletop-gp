#!/bin/zsh
# Check, build and upload TABLETOP GP to Reddit as a DRAFT (never publishes).
#   scripts/ship.sh          checks + build + upload (retries on Reddit's flaky TLS/media errors)
#   scripts/ship.sh --check  checks + build only, no upload
# Log of the last upload: /tmp/tgp-upload.log
set -u
cd "${0:A:h}/.." || exit 1

step() { print -P "%F{magenta}==>%f $1"; }
fail() { print -P "%F{red}FAILED:%f $1"; exit 1; }

step "types";  npm run -s test:types || fail "tsc"
step "lint";   npm run -s lint       || fail "eslint"
step "unit";   npm run -s test:unit > /tmp/tgp-unit.log 2>&1 || { cat /tmp/tgp-unit.log; fail "unit tests"; }
step "build";  npm run -s build > /tmp/tgp-build.log 2>&1 || { cat /tmp/tgp-build.log; fail "vite build"; }
print "client bundle: $(du -sh dist/client | cut -f1)"
[[ "${1:-}" == "--check" ]] && { step "checks passed (no upload)"; exit 0; }

# Already-uploaded assets are skipped by Devvit, so each retry only sends what is still missing.
for attempt in 1 2 3 4 5; do
  step "upload attempt $attempt"
  npx devvit upload < /dev/null > /tmp/tgp-upload.log 2>&1
  if grep -q "Visit https://developers.reddit.com/apps/" /tmp/tgp-upload.log; then
    step "uploaded (draft): https://developers.reddit.com/apps/tabletop-gp"
    exit 0
  fi
  LC_ALL=C tr '\r' '\n' < /tmp/tgp-upload.log | LC_ALL=C grep -aE "Error|wrong" | tail -2
  sleep $((attempt * 5))
done
fail "upload did not finish after 5 attempts (see /tmp/tgp-upload.log)"
