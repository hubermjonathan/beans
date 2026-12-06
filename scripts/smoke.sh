#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export BEANS_HOME="${BEANS_HOME:-$(mktemp -d)}"
beans() { node apps/host/src/bin.ts "$@"; }

beans up >"$BEANS_HOME/host.log" 2>&1 &
host=$!
trap 'kill $host' EXIT
until beans bean list >/dev/null 2>&1; do
  kill -0 $host 2>/dev/null || { cat "$BEANS_HOME/host.log"; exit 1; }
  sleep 1
done

beans bean list | grep -qx dev || beans bean create dev
beans sign-in dev

ask="What word did I ask you to remember? Reply with only the word."
beans chat send dev "Remember the word pickle. Reply with only OK."
answer=$(beans chat send dev "$ask") && echo "$answer"
grep -qi pickle <<<"$answer"
beans chat send dev /compact
answer=$(beans chat send dev "$ask") && echo "$answer"
grep -qi pickle <<<"$answer"
usage=$(beans usage dev) && echo "$usage"
grep -qE '^5-hour: [0-9]' <<<"$usage"
grep -qE '^weekly: [0-9]' <<<"$usage"
echo "Smoke test passed"
