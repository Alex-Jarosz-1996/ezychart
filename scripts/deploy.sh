#!/usr/bin/env bash
#
# Deploy a specific commit, verify the stack actually serves traffic, and roll
# back to the previous commit if it does not.
#
#   usage: deploy.sh <commit-sha>
#
# Exit codes:
#   0  the target commit is deployed and healthy
#   1  the target commit failed; the previous commit was restored and is healthy
#   2  the target commit failed AND the rollback failed — the site is down
#
# Environment overrides (all optional):
#   APP_DIR       repo checkout to deploy from   (default: $HOME/ezychart)
#   COMPOSE_FILE  compose file to use            (default: docker-compose.yml)
#   BASE_URL      URL the smoke tests hit        (default: http://localhost)
#   WAIT_TIMEOUT  seconds to wait for health     (default: 300)

set -Eeuo pipefail

DEPLOY_SHA="${1:-}"
if [ -z "$DEPLOY_SHA" ]; then
    echo "usage: deploy.sh <commit-sha>" >&2
    exit 2
fi

APP_DIR="${APP_DIR:-$HOME/ezychart}"
# Naming the base file explicitly is what keeps production off the dev config:
# left unset, docker compose also auto-loads docker-compose.override.yml, which
# serves plain HTTP with no TLS. Colon-separated for multiple files.
export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
BASE_URL="${BASE_URL:-http://localhost}"
WAIT_TIMEOUT="${WAIT_TIMEOUT:-300}"

log() { printf '[deploy] %s\n' "$*"; }

compose() { docker compose "$@"; }

# Build and start, waiting for every service to report healthy. --wait exits
# non-zero if any container fails its healthcheck within the timeout, which is
# what turns "it started" into "it works".
bring_up() {
    compose up -d --build --wait --wait-timeout "$WAIT_TIMEOUT"
}

http_code() {
    # -k: the certificate is issued for the public domain, not localhost.
    # -L: follow the port 80 -> 443 redirect in the production config.
    curl -sS -k -L -o /dev/null -w '%{http_code}' --max-time 20 "$1" 2>/dev/null || echo 000
}

# Healthchecks prove the containers are up; these prove the app is actually
# wired together and serving.
smoke_test() {
    local code

    code=$(http_code "$BASE_URL/")
    if [ "$code" != "200" ]; then
        log "smoke FAILED: GET / returned $code, want 200"
        return 1
    fi

    # An unauthenticated API call must be rejected. A 401 proves two things at
    # once: nginx is proxying through to the gateway, and the gateway is
    # enforcing auth. Anything else means the chain is broken — a 200 here
    # would mean the cache is serving data without a token.
    code=$(http_code "$BASE_URL/api/quote/AAPL")
    if [ "$code" != "401" ]; then
        log "smoke FAILED: unauthenticated GET /api/quote/AAPL returned $code, want 401"
        return 1
    fi

    log "smoke OK: SPA serves, API proxy reachable, auth enforced"
}

cd "$APP_DIR"

PREV_SHA="$(git rev-parse HEAD)"
log "current commit : $PREV_SHA"
log "target  commit : $DEPLOY_SHA"

git fetch --quiet origin
git reset --hard --quiet "$DEPLOY_SHA"

if bring_up && smoke_test; then
    log "SUCCESS — $DEPLOY_SHA is live and healthy"
    docker image prune -f >/dev/null 2>&1 || true
    exit 0
fi

log "FAILED to bring up $DEPLOY_SHA"
log "--- container logs (last 40 lines per service) ---"
compose logs --tail 40 || true
log "--- end logs ---"

# Redeploying the commit that is already checked out leaves nothing to roll
# back to; rebuilding the same tree would just fail again.
if [ "$PREV_SHA" = "$DEPLOY_SHA" ]; then
    log "CRITICAL — no previous commit to roll back to (already at $DEPLOY_SHA); the site is likely down"
    exit 2
fi

log "rolling back to $PREV_SHA"
git reset --hard --quiet "$PREV_SHA"

if bring_up && smoke_test; then
    log "ROLLED BACK — $PREV_SHA restored and healthy"
    # Still a failure: the commit that was meant to ship did not.
    exit 1
fi

log "CRITICAL — rollback to $PREV_SHA also failed; the site is likely down"
exit 2
