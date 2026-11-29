#!/bin/sh
set -eu

if ! command -v node >/dev/null 2>&1 || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)'; then
  printf '%s\n' 'AgentDraft requires Node.js 18 or newer.' >&2
  exit 1
fi

origin=$(node -e '
try {
  const url = new URL(process.argv[1]);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))) throw Error();
  process.stdout.write(url.origin);
} catch {
  console.error("Pass the AgentDraft site origin to the installer with sh -s -- ORIGIN CODE AGENT.");
  process.exit(1);
}
' "${1:-}")
code=${2:-}
agent=${3:-}
if [ -z "$code" ] || [ -z "$agent" ]; then
  printf '%s\n' 'Pass the setup code and agent ID from the AgentDraft setup prompt: sh -s -- ORIGIN CODE AGENT.' >&2
  exit 1
fi

# The CLI installs itself, its credentials and the skill into the harness skill folder.
work=$(mktemp -d "${TMPDIR:-/tmp}/agentdraft.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
cli="$work/agentdraft.mjs"
curl -fsS "$origin/api/public/agentdraft.mjs" -o "$cli"
if [ "$(head -n 1 "$cli")" != '#!/usr/bin/env node' ]; then
  printf '%s\n' 'The site did not return the AgentDraft CLI.' >&2
  exit 1
fi
node "$cli" connect "$code" --agent "$agent" --base "$origin"
