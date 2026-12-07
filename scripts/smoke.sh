#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export BEANS_HOME="${BEANS_HOME:-$(mktemp -d)}"
beans() { node apps/host/src/bin.ts "$@"; }

node apps/host/src/bin.ts up >"$BEANS_HOME/host.log" 2>&1 &
host=$!
trap 'kill $host' EXIT
until beans bean list >/dev/null 2>&1; do
  kill -0 $host 2>/dev/null || { cat "$BEANS_HOME/host.log"; exit 1; }
  sleep 1
done

beans bean list | grep -q '"name": "dev"' || beans bean create dev
beans sign-in dev
beans bean update dev --effort low >/dev/null

ask="What word did I ask you to remember? Reply with only the word."
beans chat send dev "Remember the word pickle. Reply with only OK."
answer=$(beans chat send dev "$ask") && echo "$answer"
grep -qi pickle <<<"$answer"
beans chat send dev /compact
answer=$(beans chat send dev "$ask") && echo "$answer"
grep -qi pickle <<<"$answer"
usage=$(beans usage dev) && echo "$usage"
[ "$(grep -cE '"utilization": [0-9]' <<<"$usage")" = 2 ]
echo "Smoke test passed"
