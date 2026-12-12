#!/bin/sh
# Pre-PR gate: runs the profile commands and, only on a fully green run, writes the marker the push hook accepts.
#
#   Stage 1 (deterministic, once): stack.commands.typecheck, stack.commands.lint.
#   Stage 2 (once): stack.commands.test_all. A red run stops the gate before stage 3.
#   Stage 3 (once): each stack.gates[].run, in profile order.
# The full output of every check is kept in .tmp/pre-pr-gate/<N>-<check id>.log, N the check's order in the run (cleared at the start of each run).
# A command key that is not set in .planning/config.json prints "NOT CONFIGURED: stack.commands.<key>" and the gate
# fails before anything runs: an unset command is a gap, never a skip. Set the literal `true` to state there is none.
# The marker is "$(git rev-parse --absolute-git-dir)/.pre-pr-passed" (per worktree, never in the working tree). It is
# removed at the start of every run and written at no other point than the end of a green run.
# The gate does not take the stack lock itself (the lock leaves files under .tmp/, which a new project does not ignore).
# A project whose commands use the shared stack runs it as: scripts/stack-lock.sh --label pre-pr-gate -- scripts/pre-pr-gate.sh
# Resume: "$GITDIR/.pre-pr-passed.progress" records the checks that passed and, after a red test_all or stack.gates
# entry whose failed files are certain (scripts/lib/failed-files.mjs), those files. It is keyed to HEAD plus the tree of
# the working copy (tracked and untracked, ignored files excluded); a rerun on that tree skips the recorded passes and
# runs that command with only the failed files appended (a command whose log names test files must end with the runner
# call that takes them). Any other tree, an uncomputable tree or a tree that changed during the run records and reuses
# nothing. A runner may end a red log with "Failed files: <group> <file>..." and "Rerun: <command>" (scripts/lib/failed-files.mjs
# validates both): the files are then the failed set. The command is printed; it is run as it is on the resume only when it starts
# with this check's own configured command (word boundary, plain words after it) and the Failed files line is also present,
# otherwise it is warned about and ignored (the files, or the whole check, rerun). The marker needs every configured check passed.
# A record for this tree with a line that is not "pass<TAB>key", "cmd<TAB>key<TAB>command" or "failed|rerun<TAB>key<TAB>file" fails the
# gate and is removed (the next run is a full run).
set -u

ROOT=$(cd "$(dirname "$0")/.." && pwd) || exit 1
cd "$ROOT" || exit 1

GITDIR=$(git rev-parse --absolute-git-dir 2>/dev/null) || { echo "pre-pr-gate: not inside a git repository" >&2; exit 1; }
MARKER="$GITDIR/.pre-pr-passed"
rm -f "$MARKER"

TMPD=$(mktemp -d "${TMPDIR:-/tmp}/pre-pr-gate.XXXXXX") || exit 1

# tree_state: "<HEAD> <tree of the working copy>", built in a scratch index so the real index is untouched.
tree_state() {
  _real=$(git rev-parse --git-path index) || return 1
  rm -f "$TMPD/index"
  if [ -f "$_real" ]; then cp "$_real" "$TMPD/index" || return 1; fi
  _head=$(git rev-parse --verify -q HEAD) || return 1
  GIT_INDEX_FILE="$TMPD/index" git add -A >/dev/null 2>&1 || return 1
  _tree=$(GIT_INDEX_FILE="$TMPD/index" git write-tree) || return 1
  echo "$_head $_tree"
}

PROGRESS="$GITDIR/.pre-pr-passed.progress"
STATE=$(tree_state) || STATE=""
: > "$TMPD/prev"
if [ -n "$STATE" ] && [ -f "$PROGRESS" ] && [ "$(head -n 1 "$PROGRESS")" = "$STATE" ]; then
  if ! awk -F'\t' 'NR == 1 { next }
    $1 == "pass" && NF == 2 && $2 ~ /^[0-9]+-[A-Za-z0-9._-]+$/ { next }
    $1 == "cmd" && NF == 3 && $2 ~ /^[0-9]+-[A-Za-z0-9._-]+$/ && length($3) <= 4096 { next }
    ($1 == "failed" || $1 == "rerun") && NF == 3 && $2 ~ /^[0-9]+-[A-Za-z0-9._-]+$/ && $3 ~ /^[A-Za-z0-9._][A-Za-z0-9._\/-]*$/ && $3 !~ /(^|\/)\.\.(\/|$)/ { next }
    { bad = 1; print "pre-pr-gate: malformed resume record line " NR ": " $0 > "/dev/stderr"; exit }
    END { exit bad }' "$PROGRESS"; then
    rm -rf "$PROGRESS" "$TMPD"
    echo "pre-pr-gate: $PROGRESS is malformed and was removed; nothing is carried over. Re-run: scripts/pre-pr-gate.sh" >&2
    exit 1
  fi
  tail -n +2 "$PROGRESS" > "$TMPD/prev" || { echo "pre-pr-gate: cannot read $PROGRESS" >&2; exit 1; }
fi
rm -f "$PROGRESS"
: > "$TMPD/next"
TAINTED=0
CARRIED=0

# Progress is saved on every exit, only when the tree is the one the run started on and never changed during it.
save_progress() {
  [ -n "$STATE" ] && [ "$TAINTED" -eq 0 ] && [ -s "$TMPD/next" ] || return 0
  [ "$(tree_state)" = "$STATE" ] || return 0
  { echo "$STATE"; cat "$TMPD/next"; } > "$PROGRESS.tmp" && mv "$PROGRESS.tmp" "$PROGRESS"
}
trap 'save_progress; rm -rf "$TMPD"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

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
  if (bad.length > 0) {
    for (const b of bad) console.error("NOT CONFIGURED: " + b);
    console.error("pre-pr-gate: malformed stack.gates in " + process.env.CONFIG + "; a gate that cannot run is a gap, never a skip.");
    process.exit(1);
  }
  for (const g of gates) console.log("G\t" + one(g.id) + "\t" + one(g.run));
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

FAILURES=""
FAILED=0
LOGDIR=".tmp/pre-pr-gate"
rm -rf "$LOGDIR"
mkdir -p "$LOGDIR" || exit 1
printf '*\n' > "$LOGDIR/.gitignore"

# run_check <id> <name> <command>: runs through sh -c into $LOGDIR/<N>-<id>.log, prints one PASS/FAIL line and the last 15 lines on failure.
# The counter keeps two checks whose ids sanitize alike (a/b, a_b) or equal a stage id from overwriting each other's log.
# A check recorded as passed on this tree is not run again; every result is recorded under the same key.
CHECK_N=0
PASSED_N=0
run_check() {
  CHECK_N=$((CHECK_N + 1))
  KEY="$CHECK_N-$(printf '%s' "$1" | tr -c 'A-Za-z0-9._-' '_')"
  LOG="$LOGDIR/$KEY.log"
  shift
  if grep -qxF "pass$TAB$KEY" "$TMPD/prev"; then
    echo "  PASS  $1 (carried over: passed earlier on this tree)"
    echo "pass$TAB$KEY" >> "$TMPD/next"
    CARRIED=1
    PASSED_N=$((PASSED_N + 1))
    return 0
  fi
  _start=$(date +%s)
  _rc=0
  sh -c "$2" </dev/null > "$LOG" 2>&1 || _rc=$?
  if [ -n "$STATE" ] && [ "$(tree_state)" != "$STATE" ]; then TAINTED=1; fi
  if [ "$_rc" -eq 0 ]; then
    echo "  PASS  $1 ($(( $(date +%s) - _start ))s)"
    echo "pass$TAB$KEY" >> "$TMPD/next"
    PASSED_N=$((PASSED_N + 1))
    return 0
  fi
  echo "  FAIL  $1 ($(( $(date +%s) - _start ))s, exit $_rc)"
  tail -15 "$LOG"
  echo "  full log: $LOG"
  FAILED=$((FAILED + 1))
  FAILURES="$FAILURES
  - $1"
  return "$_rc"
}

print_summary() {
  if [ "$FAILED" -eq 0 ]; then
    if [ -n "$UNCONFIGURED" ]; then
      echo "--- $1: PASSED, BUT NOT CONFIGURED (skipped):$UNCONFIGURED ---"
    else
      echo "--- $1: ALL CHECKS PASSED ---"
    fi
    return 0
  fi
  echo "--- $1: $FAILED FAILURE(S) ---"
  printf '%s\n' "$FAILURES"
  return 1
}

echo "--- Stage 1: deterministic, once ---"
[ -n "$CMD_typecheck" ] && run_check typecheck "typecheck (stack.commands.typecheck)" "$CMD_typecheck"
[ -n "$CMD_lint" ] && run_check lint "lint (stack.commands.lint)" "$CMD_lint"
if ! print_summary "Stage 1"; then
  echo "Stage 1 is red: stopping before the test stage. Fix the failures above and re-run: scripts/pre-pr-gate.sh"
  exit 1
fi

# resume_check <id> <name> <command> [<one-file command with {file}>]: run_check that, on this tree, runs only the
# files of its last red run, appended to the command. "failed<TAB>key<TAB>file" lines name the files of the last red
# run whose failed set was certain (scripts/lib/failed-files.mjs); "rerun<TAB>key<TAB>file" the files green on a rerun.
resume_check() {
  _key="$((CHECK_N + 1))-$(printf '%s' "$1" | tr -c 'A-Za-z0-9._-' '_')"
  awk -F"$TAB" -v k="$_key" '$1 == "rerun" && $2 == k { print $3 }' "$TMPD/prev" > "$TMPD/rerun"
  awk -F"$TAB" -v k="$_key" '$1 == "failed" && $2 == k { print $3 }' "$TMPD/prev" > "$TMPD/failed"
  awk -F"$TAB" -v k="$_key" '$1 == "cmd" && $2 == k { print $3 }' "$TMPD/prev" > "$TMPD/prev-cmd"
  _cmd="$3"
  _name="$2"
  if [ -s "$TMPD/prev-cmd" ]; then
    _cmd=$(cat "$TMPD/prev-cmd")
    _name="$1, the runner's own rerun command"
    CARRIED=1
  elif [ -s "$TMPD/failed" ]; then
    _cmd="$3$(sed "s/.*/ '&'/" "$TMPD/failed" | tr -d '\n')"
    _name="$1, only the $(wc -l < "$TMPD/failed" | tr -d ' ') file(s) that failed earlier on this tree"
    CARRIED=1
  fi
  _res=0
  run_check "$1" "$_name" "$_cmd" || _res=$?
  if [ "$_res" -eq 0 ]; then
    cat "$TMPD/failed" >> "$TMPD/rerun"
  # Only exit 1 is "tests failed": an interrupted run (130) can leave files unrun that its log does not show.
  elif [ "$_res" -eq 1 ] && { node scripts/lib/failed-files.mjs --rerun "$LOG" "$3" > "$TMPD/now-cmd" || : > "$TMPD/now-cmd"; node scripts/lib/failed-files.mjs "$LOG" > "$TMPD/now-failed" || : > "$TMPD/now-failed"; [ -s "$TMPD/now-cmd" ] || [ -s "$TMPD/now-failed" ]; }; then
    sed "s/^/failed$TAB$_key$TAB/" "$TMPD/now-failed" >> "$TMPD/next"
    if [ -s "$TMPD/now-failed" ]; then grep -vxF -f "$TMPD/now-failed" "$TMPD/failed" >> "$TMPD/rerun"; fi
    echo "  failed files (a gate rerun on this tree runs only these; rerun one after a fix with the command shown):"
    if [ -s "$TMPD/now-cmd" ]; then
      printf 'cmd\t%s\t%s\n' "$_key" "$(cat "$TMPD/now-cmd")" >> "$TMPD/next"
      sed 's/^/  Rerun: /' "$TMPD/now-cmd"
    fi
    while IFS= read -r _f; do
      if [ -s "$TMPD/now-cmd" ]; then echo "    $_f"
      elif [ -n "${4:-}" ]; then echo "    $_f: ${4%%"{file}"*}$_f${4#*"{file}"}"; else echo "    $_f: $3 '$_f'"; fi
    done < "$TMPD/now-failed"
  else
    echo "  failed files not certain: the next run on this tree runs $1 in full"
    : > "$TMPD/rerun"
  fi
  sort -u "$TMPD/rerun" | sed "s/^/rerun$TAB$_key$TAB/" >> "$TMPD/next"
  return "$_res"
}

echo "--- Stage 2: tests, once ---"
if [ -n "$CMD_test_all" ]; then
  TEST_RC=0
  resume_check test_all "test_all (stack.commands.test_all)" "$CMD_test_all" "$CMD_test_file" || TEST_RC=1
  if [ "$TEST_RC" -ne 0 ]; then
    print_summary "Stage 2"
    echo "Stage 2 is red: stopping before the gates. Fix the failures above and re-run: scripts/pre-pr-gate.sh"
    exit 1
  fi
fi

echo "--- Stage 3: stack.gates ---"
GATES_CONFIGURED=$(awk -F"$TAB" '$1 == "G"' "$TMPD/profile.tsv" | wc -l | tr -d ' ')
GATES_RUN=0
while IFS="$TAB" read -r kind a b; do
  [ "$kind" = G ] || continue
  GATES_RUN=$((GATES_RUN + 1))
  resume_check "$a" "gate $a" "$b" || true
done < "$TMPD/profile.tsv"
if [ "$GATES_RUN" -ne "$GATES_CONFIGURED" ]; then
  echo "NOT CONFIGURED: stack.gates ran $GATES_RUN of $GATES_CONFIGURED configured gates; no marker written." >&2
  exit 1
fi

if ! print_summary "pre-PR gate"; then
  echo "Fix the failures above, then re-run: scripts/pre-pr-gate.sh"
  exit 1
fi
awk -F"$TAB" '$1 == "rerun" { print $3 }' "$TMPD/next" | sort -u > "$TMPD/rerun"
if [ -s "$TMPD/rerun" ]; then
  echo "Test files red once on this tree and green on rerun:"
  sed 's/^/  - /' "$TMPD/rerun"
fi
if [ "$CARRIED" -eq 1 ] && { [ "$TAINTED" -eq 1 ] || [ "$(tree_state)" != "$STATE" ]; }; then
  echo "pre-pr-gate: the tree changed during a run that reused earlier passes; no marker written. Re-run: scripts/pre-pr-gate.sh" >&2
  exit 1
fi

# Final proof: every configured check ran and passed on this tree, whatever a rerun did for a single one.
EXPECTED_N=$(awk -F"$TAB" '$1 == "G" || ($1 == "C" && ($2 == "typecheck" || $2 == "lint" || $2 == "test_all"))' "$TMPD/profile.tsv" | wc -l | tr -d ' ')
if [ "$CHECK_N" -ne "$EXPECTED_N" ] || [ "$PASSED_N" -ne "$EXPECTED_N" ]; then
  echo "pre-pr-gate: $PASSED_N of $EXPECTED_N configured checks passed; no marker written." >&2
  exit 1
fi

date -u +%Y-%m-%dT%H:%M:%SZ > "$MARKER" || { echo "pre-pr-gate: cannot write $MARKER" >&2; exit 1; }
echo "Marker written: $MARKER"
exit 0
