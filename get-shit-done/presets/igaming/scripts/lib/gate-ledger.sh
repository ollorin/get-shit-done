# shellcheck shell=sh
# Gate ledger: a per-gate record of results keyed by each gate's inputs, so a rerun runs only the gates that are red or
# whose inputs changed, and the marker needs only that every gate holds a green result valid for the final tree.
# Sourced (POSIX sh, also bash under set -euo pipefail) by scripts/pre-pr-gate.sh and by a project's own gate script.
# Run from the repository root; GL_* and _g_*/_gl_* names are the lib's.
#
#   ledger_open <marker> <logdir>   removes the marker, reads $GITDIR/.pre-pr-ledger; returns 1 on a malformed ledger
#                                   (removed: the next run is a full run). Call ledger_save from the caller's EXIT trap.
#   run_gate --id ID --name NAME [--inputs 'pathspec|...'] [--suite [--one-file 'cmd {file}']] -- COMMAND
#                                   runs COMMAND with sh -c into <logdir>/<N>-<id>.log unless the ledger holds a green
#                                   result for the same key; returns the command's exit code (0 when carried over).
#   ledger_final                    0 and the marker written only when every run_gate of this run is green on this tree.
#   ledger_stop                     sends TERM to the running check; call it from the INT and TERM traps.
#
# A gate is its id (unique per run; the call order only numbers the log), so a run of some gates, in any order, keeps
# and reuses the results of the others. Key of a gate: sha of (id, command, content, HEAD). Content is the whole
# working tree (tracked and untracked, ignored files excluded) or, with --inputs, `git ls-files -s` of those pathspecs
# ('.' = the whole tree). A gate with --inputs is declared content-only: its key leaves HEAD out, so a commit that
# changes none of its inputs keeps its green. A gate without --inputs may read history, so any commit reruns it.
# Failed files: after a red run whose failed test files are certain (scripts/lib/failed-files.mjs) the next run on the
# same key runs only those files. A file red and then green on the same key is a FLAKE-SUSPECT (kept in the ledger for
# this branch, i.e. its fork point); a file suspect a second time on the branch fails the gate and stays failed until
# it passes on new inputs: fix it or quarantine it.
# --suite (a test suite): a certain run on a clean tree (working tree = HEAD) records a base commit. On a later tree the
# suite runs only the files that failed since plus those `scripts/affected-tests.mjs <base>` selects; no such file
# carries the green over. This needs the base to be an ancestor of HEAD and a whole-suite run recorded on this branch
# (an ancestor of HEAD that descends from the fork point with the default branch); otherwise, on an unmapped change
# (`full`) or any selector error, the whole suite runs.
# Not covered: ignored files (`.env*`, `node_modules`, generated code) are outside every key; delete the ledger after
# changing them. A run during which the tree changes saves nothing, and writes no marker if it reused a result.
# The ledger lines: pass<TAB>gate<TAB>key, failed<TAB>gate<TAB>key<TAB>file, base<TAB>gate<TAB>cmd-sha<TAB>base<TAB>full,
# suspect<TAB>fork-point<TAB>file.

GL_TAB=$(printf '\t')
GL_FILE_RE='^[A-Za-z0-9._][A-Za-z0-9._/-]*$'

gl_tree_state() {
  _gl_real=$(git rev-parse --git-path index) || return 1
  rm -f "$GL_TMPD/index"
  if [ -f "$_gl_real" ]; then cp "$_gl_real" "$GL_TMPD/index" || return 1; fi
  _gl_head=$(git rev-parse --verify -q HEAD) || return 1
  GIT_INDEX_FILE="$GL_TMPD/index" git add -A >/dev/null 2>&1 || return 1
  _gl_tree=$(GIT_INDEX_FILE="$GL_TMPD/index" git write-tree) || return 1
  echo "$_gl_head $_gl_tree"
}

ledger_open() {
  GL_MARKER=$1
  GL_LOGDIR=$2
  GL_GITDIR=$(git rev-parse --absolute-git-dir 2>/dev/null) || { echo "gate-ledger: not inside a git repository" >&2; return 1; }
  GL_LEDGER="$GL_GITDIR/.pre-pr-ledger"
  rm -f "$GL_MARKER" "$GL_GITDIR/.pre-pr-passed.progress"
  GL_TMPD=$(mktemp -d "${TMPDIR:-/tmp}/gate-ledger.XXXXXX") || return 1
  GL_N=0; GL_PASSED=0; GL_FAILED=0; GL_FAILURES=""; GL_TAINTED=0; GL_CARRIED=0
  GL_STATE=$(gl_tree_state) || GL_STATE=""
  GL_HEAD=${GL_STATE%% *}
  GL_TREE=${GL_STATE#* }
  GL_FORK=none
  if [ -n "$GL_STATE" ]; then GL_FORK=$(gl_fork_point) || GL_FORK=none; fi
  GL_CLEAN=0
  if [ -n "$GL_STATE" ] && [ "$(git rev-parse -q --verify 'HEAD^{tree}')" = "$GL_TREE" ]; then GL_CLEAN=1; fi
  : > "$GL_TMPD/prev"; : > "$GL_TMPD/next"; : > "$GL_TMPD/touched"
  if [ -n "$GL_STATE" ] && [ -f "$GL_LEDGER" ]; then
    if ! awk -F'\t' -v f="$GL_FILE_RE" '
      function id(x) { return x ~ /^[A-Za-z0-9._-]+$/ }
      function hex(x) { return x ~ /^[0-9a-f]+$/ }
      function file(x) { return x ~ f && x !~ /(^|\/)\.\.(\/|$)/ }
      $1 == "pass" && NF == 3 && id($2) && hex($3) { next }
      $1 == "failed" && NF == 4 && id($2) && hex($3) && file($4) { next }
      $1 == "base" && NF == 5 && id($2) && hex($3) && hex($4) && hex($5) { next }
      $1 == "suspect" && NF == 3 && (hex($2) || $2 == "none") && file($3) { next }
      { bad = 1; print "gate-ledger: malformed ledger line " NR ": " $0 > "/dev/stderr"; exit }
      END { exit bad }' "$GL_LEDGER"; then
      rm -f "$GL_LEDGER"
      GL_STATE=""
      echo "gate-ledger: $GL_LEDGER is malformed and was removed; nothing is carried over. Re-run the gate." >&2
      return 1
    fi
    cp "$GL_LEDGER" "$GL_TMPD/prev" || return 1
  fi
  mkdir -p "$GL_LOGDIR" || return 1
}

# Keeps the lines of every gate this run did not reach, replaces those of the gates it ran, unions this branch's suspects.
ledger_save() {
  [ -n "${GL_STATE:-}" ] || return 0
  if [ "$GL_TAINTED" -eq 1 ] || [ "$(gl_tree_state)" != "$GL_STATE" ]; then
    echo "gate-ledger: the tree changed during the run (a check wrote a tracked or untracked non-ignored file); no result saved" >&2
    return 0
  fi
  {
    awk -F'\t' -v t="$(tr '\n' ' ' < "$GL_TMPD/touched")" 'BEGIN { n = split(t, a, " "); for (i = 1; i <= n; i++) T[a[i]] = 1 }
      $1 != "suspect" && !($2 in T)' "$GL_TMPD/prev"
    grep -v "^suspect$GL_TAB" "$GL_TMPD/next" || :
    { grep -h "^suspect$GL_TAB$GL_FORK$GL_TAB" "$GL_TMPD/prev" "$GL_TMPD/next" || :; } | sort -u
  } > "$GL_LEDGER.tmp" && mv "$GL_LEDGER.tmp" "$GL_LEDGER"
}

ledger_cleanup() { if [ -n "${GL_TMPD:-}" ]; then rm -rf "$GL_TMPD"; fi; }

# Sends TERM to the running check (its process group, else the command and its direct children); call it from the
# caller's INT and TERM traps.
ledger_stop() {
  [ -n "${GL_CHILD:-}" ] || return 0
  if [ "${GL_CHILD_GROUP:-0}" -eq 1 ] && kill -TERM "-$GL_CHILD" 2>/dev/null; then return 0; fi
  pkill -TERM -P "$GL_CHILD" 2>/dev/null || :
  kill -TERM "$GL_CHILD" 2>/dev/null || :
}

gl_key() {
  [ -n "$GL_STATE" ] || return 0
  {
    printf '%s\n%s\n' "$1" "$2"
    if [ -n "$3" ]; then
      printf '%s\n' "$3" | tr '|' '\n' | GIT_INDEX_FILE="$GL_TMPD/index" xargs git ls-files -s -- || echo "unreadable $$"
    else
      echo "$GL_TREE"
      echo "$GL_HEAD"
    fi
  } | git hash-object --stdin
}

gl_fork_point() {
  for _gl_ref in "$(git symbolic-ref -q --short refs/remotes/origin/HEAD)" origin/main origin/master main master; do
    [ -n "$_gl_ref" ] || continue
    if git rev-parse -q --verify "$_gl_ref^{commit}" >/dev/null; then git merge-base HEAD "$_gl_ref" && return 0; fi
  done
  return 1
}

# gl_selection <gate> <cmd-sha>: writes the files to run to $GL_TMPD/sel and the base line fields to GL_BASE/GL_FULL;
# returns 1 when the whole suite must run.
gl_selection() {
  GL_BASE=""; GL_FULL=""
  _gl_b=$(awk -F'\t' -v k="$1" -v c="$2" '$1 == "base" && $2 == k && $3 == c { print $4 " " $5 }' "$GL_TMPD/prev" | tail -n 1)
  [ -n "$_gl_b" ] || return 1
  _gl_base=${_gl_b% *}; _gl_full=${_gl_b#* }
  [ "$GL_FORK" != none ] || return 1
  git merge-base --is-ancestor "$_gl_base" HEAD 2>/dev/null || return 1
  git merge-base --is-ancestor "$_gl_full" HEAD 2>/dev/null || return 1
  git merge-base --is-ancestor "$GL_FORK" "$_gl_full" 2>/dev/null || return 1
  node scripts/affected-tests.mjs "$_gl_base" > "$GL_TMPD/aff" 2>/dev/null || return 1
  node -e '
    const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const re = new RegExp(process.argv[2]);
    if (j.full !== false || !Array.isArray(j.files)) process.exit(1);
    if (j.files.some((f) => typeof f !== "string" || !re.test(f) || f.split("/").includes(".."))) process.exit(1);
    for (const f of j.files) console.log(f);' "$GL_TMPD/aff" "$GL_FILE_RE" > "$GL_TMPD/afffiles" || return 1
  awk -F'\t' -v k="$1" '$1 == "failed" && $2 == k { print $4 }' "$GL_TMPD/prev" | while IFS= read -r _gl_f; do
    if [ -f "$_gl_f" ]; then echo "$_gl_f"; fi
  done > "$GL_TMPD/carried"
  sort -u "$GL_TMPD/afffiles" "$GL_TMPD/carried" > "$GL_TMPD/sel"
  GL_BASE=$_gl_base; GL_FULL=$_gl_full
}

gl_pass() {
  echo "  PASS  $1"
  echo "pass$GL_TAB$2$GL_TAB$3" >> "$GL_TMPD/next"
  GL_PASSED=$((GL_PASSED + 1))
}

gl_fail() {
  GL_FAILED=$((GL_FAILED + 1))
  GL_FAILURES="$GL_FAILURES
  - $1"
}

run_gate() {
  _g_id=""; _g_name=""; _g_inputs=""; _g_suite=0; _g_one=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --id|--name|--inputs|--one-file)
        [ $# -ge 2 ] || { echo "run_gate: $1 needs a value" >&2; return 2; }
        case "$1" in --id) _g_id=$2 ;; --name) _g_name=$2 ;; --inputs) _g_inputs=$2 ;; --one-file) _g_one=$2 ;; esac
        shift 2 ;;
      --suite) _g_suite=1; shift ;;
      --) shift; break ;;
      *) echo "run_gate: unknown option $1" >&2; return 2 ;;
    esac
  done
  _g_cmd="$*"
  [ -n "$_g_id" ] && [ -n "$_g_cmd" ] || { echo "run_gate: --id and a command are required" >&2; return 2; }
  [ -n "$_g_name" ] || _g_name=$_g_id
  _g_k=$(printf '%s' "$_g_id" | tr -c 'A-Za-z0-9._-' '_')
  # A sanitized id gets a hash of the raw one, so ids that sanitize alike (a/b, a_b) stay two gates.
  if [ "$_g_k" != "$_g_id" ]; then _g_k="$_g_k.$(printf '%s' "$_g_id" | git hash-object --stdin | cut -c1-8)"; fi
  if grep -qxF "$_g_k" "$GL_TMPD/touched"; then echo "run_gate: id $_g_id is used twice in one run" >&2; return 2; fi
  GL_N=$((GL_N + 1))
  _g_log="$GL_LOGDIR/$GL_N-$_g_k.log"
  _g_key=$(gl_key "$_g_k" "$_g_cmd" "$_g_inputs")
  _g_csha=$(printf '%s' "$_g_cmd" | git hash-object --stdin)
  echo "$_g_k" >> "$GL_TMPD/touched"
  if [ -n "$_g_key" ] && grep -qxF "pass$GL_TAB$_g_k$GL_TAB$_g_key" "$GL_TMPD/prev"; then
    echo "  PASS  $_g_name (carried over: passed earlier on these inputs)"
    awk -F'\t' -v k="$_g_k" '$1 != "suspect" && $2 == k' "$GL_TMPD/prev" >> "$GL_TMPD/next"
    GL_CARRIED=1; GL_PASSED=$((GL_PASSED + 1))
    return 0
  fi
  awk -F'\t' -v k="$_g_k" -v c="$_g_key" '$1 == "failed" && $2 == k && $3 == c && c != "" { print $4 }' "$GL_TMPD/prev" > "$GL_TMPD/failed"
  _g_mode=full; _g_run=$_g_cmd; _g_label=$_g_name; GL_BASE=""; GL_FULL=""
  if [ -s "$GL_TMPD/failed" ]; then
    _g_mode=failed
    _g_run="$_g_cmd$(sed "s/.*/ '&'/" "$GL_TMPD/failed" | tr -d '\n')"
    _g_label="$_g_name, only the $(wc -l < "$GL_TMPD/failed" | tr -d ' ') file(s) that failed earlier on these inputs"
    GL_CARRIED=1
    awk -F'\t' -v k="$_g_k" -v c="$_g_csha" '$1 == "base" && $2 == k && $3 == c { print $4 " " $5 }' "$GL_TMPD/prev" | tail -n 1 > "$GL_TMPD/oldbase"
    if [ -s "$GL_TMPD/oldbase" ]; then _g_b=$(cat "$GL_TMPD/oldbase"); GL_BASE=${_g_b% *}; GL_FULL=${_g_b#* }; fi
  elif [ "$_g_suite" -eq 1 ] && gl_selection "$_g_k" "$_g_csha"; then
    _g_mode=selected
    GL_CARRIED=1
    if [ ! -s "$GL_TMPD/sel" ]; then
      gl_pass "$_g_name (carried over: no test failed or affected since the suite was green at ${GL_BASE%"${GL_BASE#???????}"})" "$_g_k" "$_g_key"
      echo "base$GL_TAB$_g_k$GL_TAB$_g_csha$GL_TAB$GL_BASE$GL_TAB$GL_FULL" >> "$GL_TMPD/next"
      return 0
    fi
    _g_run="$_g_cmd$(sed "s/.*/ '&'/" "$GL_TMPD/sel" | tr -d '\n')"
    _g_label="$_g_name, only the $(wc -l < "$GL_TMPD/sel" | tr -d ' ') file(s) failed or affected since ${GL_BASE%"${GL_BASE#???????}"}"
  fi
  _g_start=$(date +%s)
  _g_rc=0
  # Background plus wait, so a signal trap runs at once; in its own process group where the shell allows job control
  # without a terminal (bash does, dash does not), so ledger_stop can end the whole command tree.
  case $- in *m*) _g_m=1 ;; *) _g_m=0; set -m 2>/dev/null || : ;; esac
  case $- in *m*) GL_CHILD_GROUP=1 ;; *) GL_CHILD_GROUP=0 ;; esac
  sh -c "$_g_run" </dev/null > "$_g_log" 2>&1 &
  GL_CHILD=$!
  if [ "$_g_m" -eq 0 ]; then set +m; fi
  wait "$GL_CHILD" || _g_rc=$?
  GL_CHILD=""
  if [ -n "$GL_STATE" ] && [ "$(gl_tree_state)" != "$GL_STATE" ]; then GL_TAINTED=1; fi
  _g_secs=$(( $(date +%s) - _g_start ))
  _g_certain=0
  : > "$GL_TMPD/nowf"
  if [ "$_g_rc" -eq 0 ]; then
    _g_certain=1
  elif [ "$_g_rc" -eq 1 ] && { node scripts/lib/failed-files.mjs "$_g_log" > "$GL_TMPD/nowf" || : > "$GL_TMPD/nowf"; [ -s "$GL_TMPD/nowf" ]; }; then
    _g_certain=1
  fi
  _g_twice=""
  if [ "$_g_mode" = failed ] && [ "$_g_certain" -eq 1 ]; then
    grep -vxF -f "$GL_TMPD/nowf" "$GL_TMPD/failed" > "$GL_TMPD/suspects" || :
    while IFS= read -r _g_f; do
      echo "suspect$GL_TAB$GL_FORK$GL_TAB$_g_f" >> "$GL_TMPD/next"
      if grep -qxF "suspect$GL_TAB$GL_FORK$GL_TAB$_g_f" "$GL_TMPD/prev"; then
        _g_twice="$_g_twice $_g_f"
        echo "failed$GL_TAB$_g_k$GL_TAB$_g_key$GL_TAB$_g_f" >> "$GL_TMPD/next"
      fi
    done < "$GL_TMPD/suspects"
    if [ -s "$GL_TMPD/suspects" ]; then
      echo "  FLAKE-SUSPECT (red, then green on the same inputs):"
      sed 's/^/    - /' "$GL_TMPD/suspects"
    fi
  fi
  if [ "$_g_rc" -eq 0 ] && [ -z "$_g_twice" ]; then
    gl_pass "$_g_label (${_g_secs}s)" "$_g_k" "$_g_key"
  elif [ "$_g_rc" -eq 0 ]; then
    echo "  FAIL  $_g_label: FLAKE-SUSPECT a second time:$_g_twice; fix the test or quarantine it"
    gl_fail "$_g_name (flaky:$_g_twice)"
    _g_rc=1
  else
    echo "  FAIL  $_g_label (${_g_secs}s, exit $_g_rc)"
    tail -15 "$_g_log"
    echo "  full log: $_g_log"
    gl_fail "$_g_name"
    if [ "$_g_certain" -eq 1 ]; then
      sed "s/^/failed$GL_TAB$_g_k$GL_TAB$_g_key$GL_TAB/" "$GL_TMPD/nowf" >> "$GL_TMPD/next"
      echo "  failed files (a rerun runs only these until they pass; rerun one after a fix with the command shown):"
      while IFS= read -r _g_f; do
        if [ -n "$_g_one" ]; then echo "    $_g_f: ${_g_one%%"{file}"*}$_g_f${_g_one#*"{file}"}"; else echo "    $_g_f: $_g_cmd '$_g_f'"; fi
      done < "$GL_TMPD/nowf"
      if node scripts/lib/failed-files.mjs --rerun "$_g_log" > "$GL_TMPD/hint"; then sed 's/^/  Rerun (the runner'"'"'s hint, informational, never executed): /' "$GL_TMPD/hint"; fi
    else
      echo "  failed files not certain: the next run runs $_g_id in full"
    fi
  fi
  if [ "$_g_suite" -eq 1 ] && [ "$_g_certain" -eq 1 ]; then
    if [ "$_g_mode" = full ]; then GL_FULL=$GL_HEAD; fi
    if [ "$GL_CLEAN" -eq 1 ]; then GL_BASE=$GL_HEAD; fi
    if [ -n "$GL_BASE" ] && [ -n "$GL_FULL" ]; then echo "base$GL_TAB$_g_k$GL_TAB$_g_csha$GL_TAB$GL_BASE$GL_TAB$GL_FULL" >> "$GL_TMPD/next"; fi
  fi
  return "$_g_rc"
}

ledger_final() {
  if [ "$GL_FAILED" -gt 0 ]; then return 1; fi
  if [ "$GL_CARRIED" -eq 1 ] && { [ "$GL_TAINTED" -eq 1 ] || [ "$(gl_tree_state)" != "$GL_STATE" ]; }; then
    echo "gate-ledger: the tree changed during a run that reused earlier results; no marker written. Re-run the gate." >&2
    return 1
  fi
  if [ "$GL_PASSED" -ne "$GL_N" ]; then
    echo "gate-ledger: $GL_PASSED of $GL_N gates passed; no marker written." >&2
    return 1
  fi
  date -u +%Y-%m-%dT%H:%M:%SZ > "$GL_MARKER" || { echo "gate-ledger: cannot write $GL_MARKER" >&2; return 1; }
  echo "Marker written: $GL_MARKER"
}
