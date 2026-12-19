#!/bin/sh
# Pre-PR gate: runs the profile commands and, only when every check holds a green result for this tree, writes the
# marker the push hook accepts.
#
#   Stage 1 (deterministic): stack.commands.typecheck, stack.commands.lint (content-only: --inputs .).
#   Stage 2: stack.commands.test_all, a suite. A red run stops the gate before stage 3.
#   Stage 3: each stack.gates[].run, in profile order; an entry may declare "inputs": [<git pathspec>...] (content-only).
# Each check runs through scripts/lib/gate-ledger.sh: a check whose inputs hold a green result in the ledger is carried
# over, a red one reruns only its failed files, a suite reruns only the files failed or affected since its last green,
# and how the greens were reached does not matter (the ledger header states the keys, the flake and the suite rules).
# The full output of every check is kept in .tmp/pre-pr-gate/<N>-<check id>.log, N the check's order in the run (cleared at the start of each run).
# A command key that is not set in .planning/config.json prints "NOT CONFIGURED: stack.commands.<key>" and the gate
# fails before anything runs: an unset command is a gap, never a skip. Set the literal `true` to state there is none.
# The marker is "$(git rev-parse --absolute-git-dir)/.pre-pr-passed" (per worktree, never in the working tree). It is
# removed at the start of every run and written at no other point than the end of a run where every check is green.
# The gate does not take the stack lock itself (the lock leaves files under .tmp/, which a new project does not ignore).
# A project whose commands use the shared stack runs it as: scripts/stack-lock.sh --label pre-pr-gate -- scripts/pre-pr-gate.sh
# To force a full run, delete "$(git rev-parse --absolute-git-dir)/.pre-pr-ledger".
set -u

ROOT=$(cd "$(dirname "$0")/.." && pwd) || exit 1
cd "$ROOT" || exit 1
. scripts/lib/gate-ledger.sh

GITDIR=$(git rev-parse --absolute-git-dir 2>/dev/null) || { echo "pre-pr-gate: not inside a git repository" >&2; exit 1; }
LOGDIR=".tmp/pre-pr-gate"
rm -rf "$LOGDIR"
trap 'ledger_save; ledger_cleanup' EXIT
trap 'ledger_stop; exit 130' INT
trap 'ledger_stop; exit 143' TERM
ledger_open "$GITDIR/.pre-pr-passed" "$LOGDIR" || exit 1
printf '*\n' > "$LOGDIR/.gitignore"
TMPD=$GL_TMPD

# One read of the profile: "C<TAB>key<TAB>command" per set command, "G<TAB>id<TAB>run" per gate.
CONFIG=".planning/config.json"
if ! CONFIG="$CONFIG" node -e '
  const fs = require("fs");
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(process.env.CONFIG, "utf8")); } catch (e) { console.error("pre-pr-gate: cannot read " + process.env.CONFIG + ": " + e.message); process.exit(1); }
  const one = (v) => String(v).replace(/[\t\r\n]+/g, " ").trim();
  const stack = (cfg && cfg.stack) || {};
  const cmds = stack.commands || {};
  for (const k of ["typecheck", "lint", "test_all"]) {
    if (cmds[k] === null || cmds[k] === "none") console.log("N\t" + k + "\t");
    else if (typeof cmds[k] === "string" && cmds[k].trim() !== "") console.log("C\t" + k + "\t" + one(cmds[k]));
  }
  if (typeof cmds.test_file === "string" && cmds.test_file.includes("{file}")) console.log("C\ttest_file\t" + one(cmds.test_file));
  const bad = [];
  if (stack.gates !== undefined && !Array.isArray(stack.gates)) bad.push("stack.gates is not an array");
  const gates = Array.isArray(stack.gates) ? stack.gates : [];
  const text = (v) => typeof v === "string" && v.trim() !== "";
  gates.forEach((g, i) => { if (!g || !text(g.id) || !text(g.run)) bad.push("stack.gates[" + i + "] needs a non-empty id and run"); });
  const pathspec = (p) => typeof p === "string" && /^[^\s|]+$/.test(p);
  gates.forEach((g, i) => { if (g && g.inputs !== undefined && !(Array.isArray(g.inputs) && g.inputs.length > 0 && g.inputs.every(pathspec))) bad.push("stack.gates[" + i + "].inputs must be a non-empty list of git pathspecs without spaces or |"); });
  if (bad.length > 0) {
    for (const b of bad) console.error("NOT CONFIGURED: " + b);
    console.error("pre-pr-gate: malformed stack.gates in " + process.env.CONFIG + "; a gate that cannot run is a gap, never a skip.");
    process.exit(1);
  }
  for (const g of gates) console.log("G\t" + one(g.id) + "\t" + one(g.run) + "\t" + (g.inputs || []).join("|"));
' > "$TMPD/profile.tsv"; then
  exit 1
fi

TAB=$(printf '\t')
CMD_typecheck=""; CMD_lint=""; CMD_test_all=""; CMD_test_file=""
UNCONFIGURED=""
while IFS="$TAB" read -r kind a b; do
  if [ "$kind" = N ]; then UNCONFIGURED="$UNCONFIGURED $a"; continue; fi
  [ "$kind" = C ] || continue
  case "$a" in
    typecheck) CMD_typecheck="$b" ;;
    lint) CMD_lint="$b" ;;
    test_all) CMD_test_all="$b" ;;
    test_file) CMD_test_file="$b" ;;
  esac
done < "$TMPD/profile.tsv"

MISSING=0
for key in typecheck lint test_all; do
  eval "val=\$CMD_$key"
  case " $UNCONFIGURED " in *" $key "*) continue ;; esac
  if [ -z "$val" ]; then
    echo "NOT CONFIGURED: stack.commands.$key"
    MISSING=$((MISSING + 1))
  fi
done
if [ "$MISSING" -gt 0 ]; then
  echo "pre-pr-gate: $MISSING command(s) not configured in $CONFIG; set each, or the literal true to state there is none." >&2
  exit 1
fi

# An acknowledged "none" (null or "none") is skipped, never run and never counted as a pass: it is named in the stage
# output and again in the final line.
for key in $UNCONFIGURED; do echo "WARNING: stack.commands.$key is not configured yet (acknowledged none): skipped, not passed"; done

print_summary() {
  if [ "$GL_FAILED" -eq 0 ]; then
    if [ -n "$UNCONFIGURED" ]; then
      echo "--- $1: PASSED, BUT NOT CONFIGURED (skipped):$UNCONFIGURED ---"
    else
      echo "--- $1: ALL CHECKS PASSED ---"
    fi
    return 0
  fi
  echo "--- $1: $GL_FAILED FAILURE(S) ---"
  printf '%s\n' "$GL_FAILURES"
  return 1
}

echo "--- Stage 1: deterministic ---"
[ -n "$CMD_typecheck" ] && run_gate --id typecheck --name "typecheck (stack.commands.typecheck)" --inputs . -- "$CMD_typecheck"
[ -n "$CMD_lint" ] && run_gate --id lint --name "lint (stack.commands.lint)" --inputs . -- "$CMD_lint"
if ! print_summary "Stage 1"; then
  echo "Stage 1 is red: stopping before the test stage. Fix the failures above and re-run: scripts/pre-pr-gate.sh"
  exit 1
fi

echo "--- Stage 2: tests ---"
if [ -n "$CMD_test_all" ]; then
  TEST_RC=0
  run_gate --id test_all --name "test_all (stack.commands.test_all)" --suite --one-file "$CMD_test_file" -- "$CMD_test_all" || TEST_RC=1
  if [ "$TEST_RC" -ne 0 ]; then
    print_summary "Stage 2"
    echo "Stage 2 is red: stopping before the gates. Fix the failures above and re-run: scripts/pre-pr-gate.sh"
    exit 1
  fi
fi

echo "--- Stage 3: stack.gates ---"
GATES_CONFIGURED=$(awk -F"$TAB" '$1 == "G"' "$TMPD/profile.tsv" | wc -l | tr -d ' ')
GATES_RUN=0
while IFS="$TAB" read -r kind a b c; do
  [ "$kind" = G ] || continue
  GATES_RUN=$((GATES_RUN + 1))
  if [ -n "$c" ]; then run_gate --id "$a" --name "gate $a" --inputs "$c" -- "$b" || true; else run_gate --id "$a" --name "gate $a" -- "$b" || true; fi
done < "$TMPD/profile.tsv"
if [ "$GATES_RUN" -ne "$GATES_CONFIGURED" ]; then
  echo "NOT CONFIGURED: stack.gates ran $GATES_RUN of $GATES_CONFIGURED configured gates; no marker written." >&2
  exit 1
fi

if ! print_summary "pre-PR gate"; then
  echo "Fix the failures above, then re-run: scripts/pre-pr-gate.sh"
  exit 1
fi
# Final proof: every configured check ran or was carried over green for this tree.
EXPECTED_N=$(awk -F"$TAB" '$1 == "G" || ($1 == "C" && ($2 == "typecheck" || $2 == "lint" || $2 == "test_all"))' "$TMPD/profile.tsv" | wc -l | tr -d ' ')
if [ "$GL_N" -ne "$EXPECTED_N" ]; then
  echo "pre-pr-gate: $GL_N of $EXPECTED_N configured checks ran; no marker written." >&2
  exit 1
fi
ledger_final || exit 1
exit 0
