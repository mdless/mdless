#!/bin/sh
# Checks that a pull-request title follows conventional commits with a scope,
# and prints the release it will give after a squash merge.
# Usage: sh scripts/check-pr-title.sh "feat(cli): add --every"
# CI runs it on every pull request (.github/workflows/pr-title.yml).
# The scope says what the change touches. It never decides the release: the
# changed files do (apps/cli/scripts/release-commits.mjs).
set -eu

TITLE=${1:-}

# Keep in sync with the Releasing section of AGENTS.md.
SCOPES="cli desktop core ci deps repo"

fail() {
  cat >&2 <<MSG
✗ $1
  title: "$TITLE"

  The title must look like "<type>(<scope>): <description>", in lowercase.
  Several scopes are separated by a comma: "feat(cli,desktop): ...".
  Add "!" before ":" for a breaking change.
  Scopes: $(printf '%s' "$SCOPES" | sed 's/ /, /g')
    cli      the CLI (apps/cli)
    desktop  the desktop app (apps/desktop)
    core     the shared code (packages/core)
    ci       GitHub workflows and release scripts
    deps     dependencies
    repo     the rest: root files, docs, agent skills
  Types:
    fix / perf                                    -> patch release
    feat                                          -> minor release
    feat!                                         -> major release
    chore / docs / refactor / test / build / ci / style -> no release
  Only a change to apps/cli or packages/core gives a release.
  To undo a released change, use "fix(cli): revert ...". The type "revert" gives no release.
MSG
  exit 1
}

printf '%s' "$TITLE" | grep -Eq '^[a-z]+(\([a-z,]*\))?!?: [^ ]' || fail "the title does not follow conventional commits"

TYPE=$(printf '%s' "$TITLE" | sed -E 's/^([a-z]+).*/\1/')
case "$TYPE" in
  feat) RELEASE=minor ;;
  fix | perf) RELEASE=patch ;;
  chore | docs | refactor | test | build | ci | style) RELEASE=none ;;
  revert) fail 'the type "revert" gives no release. Use "fix(<scope>): revert ..." to publish the undo' ;;
  *) fail "unknown type \"$TYPE\"" ;;
esac

printf '%s' "$TITLE" | grep -Eq '^[a-z]+\(' || fail "the title has no scope"
SCOPE=$(printf '%s' "$TITLE" | sed -E 's/^[a-z]+\(([^)]*)\).*/\1/')
[ -n "$SCOPE" ] || fail "the scope is empty"
for s in $(printf '%s' "$SCOPE" | tr ',' ' '); do
  case " $SCOPES " in
    *" $s "*) ;;
    *) fail "unknown scope \"$s\"" ;;
  esac
done
case "$SCOPE" in
  ,* | *, | *,,*) fail "the scope \"$SCOPE\" has an empty part" ;;
esac

if printf '%s' "$TITLE" | grep -Eq '^[a-z]+(\([^)]*\))?!:'; then
  RELEASE=major
fi

if [ "$RELEASE" = none ]; then
  echo "✓ \"$TITLE\" -> no release"
else
  echo "✓ \"$TITLE\" -> $RELEASE release, if it changes apps/cli or packages/core"
fi
