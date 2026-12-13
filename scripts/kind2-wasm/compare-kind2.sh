#!/usr/bin/env bash
#
# Checks that Kind 2 in WebAssembly answers as native Kind 2: both run each
# program of Kind 2's regression tests with cvc5 (or Z3), and their exit codes
# must be the same (0 all valid, 40 falsifiable, 30 incomplete, 1-5 errors).
#
#   NATIVE=path/to/kind2 CVC5=path/to/cvc5 scripts/kind2-wasm/compare-kind2.sh
#   SOLVER=Z3 NATIVE=path/to/kind2 Z3=path/to/z3 scripts/kind2-wasm/compare-kind2.sh
#   STEP=6 ... compare-kind2.sh        # every 6th program only
#
#   success/arrays.lus          0  0.4s   0  1.1s  SAME
#   falsifiable/counter.lus    40  0.3s  40  0.9s  SAME
#   ...
#   1218 SAME, 0 DIFF
#
# NATIVE is a kind2 of the same commit as the WebAssembly one; CVC5 a cvc5, or
# Z3 a z3, of the same version as the WebAssembly one. TIMEOUT is per program (default 30 s).

set -uo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
WASM=${WASM:-"$ROOT/public/kind2"}
TESTS=${TESTS:-"$ROOT/.cache/src/kind2/tests/regression"}
TIMEOUT=${TIMEOUT:-30}
STEP=${STEP:-1}
JOBS=${JOBS:-8}
: "${NATIVE:?set NATIVE to a native kind2}"
SOLVER=${SOLVER:-CVC5}
case "$SOLVER" in
  CVC5) SOLVER_BIN="--cvc5_bin ${CVC5:?set CVC5 to a native cvc5}" ; ITP=cvc5qe ;;
  Z3) SOLVER_BIN="--z3_bin ${Z3:?set Z3 to a native z3}" ; ITP=z3qe ;;
  *) echo "SOLVER is CVC5 or Z3" >&2; exit 1 ;;
esac

export WASM TESTS TIMEOUT NATIVE SOLVER_BIN ROOT
# The solver does the interpolation of IC3IA too, as in the browser: natively,
# Kind 2 would otherwise use MathSAT or SMTInterpol if it finds them.
ARGS="--color false --check_subproperties true --timeout $TIMEOUT --smt_solver $SOLVER --smt_itp_solver $ITP"
export ARGS

one() {
  local f=$1 rel=${1#"$TESTS"/} start end n w nt wt
  # A hard limit, past the timeout of Kind 2; macOS has no timeout(1).
  local limit=$((TIMEOUT * 2 + 30))
  start=$(perl -MTime::HiRes=time -e 'print time')
  perl -e 'alarm shift; exec @ARGV' "$limit" "$NATIVE" $ARGS $SOLVER_BIN "$f" >/dev/null 2>&1
  n=$?
  end=$(perl -MTime::HiRes=time -e 'print time')
  nt=$(perl -e "printf '%.1f', $end - $start")
  start=$end
  perl -e 'alarm shift; exec @ARGV' "$limit" node "$ROOT/scripts/kind2-wasm/run-kind2.cjs" "$WASM" $ARGS "$f" >/dev/null 2>&1
  w=$?
  end=$(perl -MTime::HiRes=time -e 'print time')
  wt=$(perl -e "printf '%.1f', $end - $start")
  printf '%-60s %3s %6ss %3s %6ss  %s\n' "$rel" "$n" "$nt" "$w" "$wt" "$([ "$n" = "$w" ] && echo SAME || echo DIFF)"
}
export -f one

find "$TESTS" -name '*.lus' | sort | awk -v step="$STEP" 'NR % step == 0' \
  | xargs -P "$JOBS" -n 1 bash -c 'one "$0"' | sort > "${OUT:-/dev/stdout}"
