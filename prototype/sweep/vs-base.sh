#!/usr/bin/env bash
# Regression gate: sweep the engine at <base> (default origin/main) and at the
# working tree, report where the branch supports LESS, then run check_stl.py on
# every changed case of both builds. Exit 1 on any blocking regression.
# A case more than 2x slower and over 1 s blocks too: the flagged cases are
# re-timed twice more, base and head one at a time, and judged on the best run.
#
#   prototype/sweep/vs-base.sh [base-ref]        # e.g. origin/main, a sha
#   NOCHECK=1 prototype/sweep/vs-base.sh         # skip the (slower) check_stl pass
#   FULL=1 prototype/sweep/vs-base.sh            # Full coverage on a chosen set of parts (never runs check_stl)
set -uo pipefail
BASE="${1:-origin/main}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WORK="$(mktemp -d -t sf-sweep.XXXXXX)"
cleanup() { git -C "$ROOT" worktree remove --force "$WORK/base" >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT

git -C "$ROOT" fetch -q origin 2>/dev/null || true
git -C "$ROOT" worktree add -q --detach "$WORK/base" "$BASE" || exit 2
echo "base $(git -C "$WORK/base" log --oneline -1)"
echo "head $(git -C "$ROOT" log --oneline -1)$(git -C "$ROOT" diff --quiet -- web || echo ' + uncommitted web/ changes')"
echo "load $(uptime | sed 's/.*load average[s]*: //')  (timings are noisy above ~3)"

SET=(); [ -n "${FULL:-}" ] && SET=(--full)
deno run -A "$HERE/sweep.js" --web "$WORK/base/web" --out "$WORK/base.json" ${SET[@]+"${SET[@]}"} &
deno run -A "$HERE/sweep.js" --web "$ROOT/web" --out "$WORK/head.json" ${SET[@]+"${SET[@]}"} &
wait

# Re-time any case that came out slower, one build at a time, so the gate judges
# each side's best of three runs rather than one run beside the other build.
deno run -A "$HERE/compare.js" "$WORK/base.json" "$WORK/head.json" --slow "$WORK/slow.json" --slow-only
RETIMED=()
if [ -s "$WORK/slow.json" ] && [ "$(cat "$WORK/slow.json")" != "[]" ]; then
  echo "re-timing them: base and head alternately, twice each"
  for i in 2 3; do
    deno run -A "$HERE/sweep.js" --web "$WORK/base/web" --out "$WORK/base$i.json" --only "$WORK/slow.json" ${SET[@]+"${SET[@]}"} >/dev/null
    deno run -A "$HERE/sweep.js" --web "$ROOT/web" --out "$WORK/head$i.json" --only "$WORK/slow.json" ${SET[@]+"${SET[@]}"} >/dev/null
  done
  RETIMED=(--retimed "$WORK/base2.json,$WORK/base3.json" "$WORK/head2.json,$WORK/head3.json")
fi

echo
deno run -A "$HERE/compare.js" "$WORK/base.json" "$WORK/head.json" --changed "$WORK/changed.json" ${RETIMED[@]+"${RETIMED[@]}"}
status=$?

if [ -z "${NOCHECK:-}${FULL:-}" ]; then
  echo
  deno run -A "$HERE/sweep.js" --web "$WORK/base/web" --out "$WORK/b2.json" --export "$WORK/exp-base" --only "$WORK/changed.json" >/dev/null &
  deno run -A "$HERE/sweep.js" --web "$ROOT/web" --out "$WORK/h2.json" --export "$WORK/exp-head" --only "$WORK/changed.json" >/dev/null &
  wait
  python3 "$HERE/check_diff.py" "$WORK/exp-base" "$WORK/exp-head" || status=1
fi
[ -n "${KEEP:-}" ] && { cp "$WORK"/*.json "$KEEP"/ 2>/dev/null; echo "kept json in $KEEP"; }
exit $status
