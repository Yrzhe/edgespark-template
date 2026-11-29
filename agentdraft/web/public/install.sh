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
  console.error("Pass the AgentDraft site origin to the installer with sh -s -- ORIGIN.");
  process.exit(1);
}
' "${1:-}")

umask 077
root="$HOME/.agentdraft"
bin="$root/bin"
mkdir -p "$bin"
download=$(mktemp "$bin/agentdraft.XXXXXX")
site=$(mktemp "$root/site.XXXXXX")
module=$(mktemp "$bin/package.XXXXXX")
trap 'for temp in "$download" "$site" "$module"; do if [ -f "$temp" ]; then unlink "$temp"; fi; done' EXIT
trap 'exit 1' HUP INT TERM

curl -fsS "$origin/api/public/agentdraft.mjs" -o "$download"
if [ "$(head -n 1 "$download")" != '#!/usr/bin/env node' ]; then
  printf '%s\n' 'The site did not return the AgentDraft CLI.' >&2
  exit 1
fi
printf '%s\n' '{"type":"module"}' > "$module"
printf '%s\n' "$origin" > "$site"
chmod 755 "$download"
mv "$module" "$bin/package.json"
mv "$download" "$bin/agentdraft"
mv "$site" "$root/site"

local_bin="$HOME/.local/bin"
case ":${PATH:-}:" in
  *":$local_bin:"*)
    mkdir -p "$local_bin"
    if [ -L "$local_bin/agentdraft" ] && [ "$(readlink "$local_bin/agentdraft")" = "$bin/agentdraft" ]; then
      printf '%s\n' 'AgentDraft updated.'
    elif [ ! -e "$local_bin/agentdraft" ] && [ ! -L "$local_bin/agentdraft" ]; then
      ln -s "$bin/agentdraft" "$local_bin/agentdraft"
      printf '%s\n' 'AgentDraft installed.'
    else
      printf '%s\n' 'AgentDraft installed. Add to PATH: export PATH="$HOME/.agentdraft/bin:$PATH"'
    fi
    ;;
  *)
    printf '%s\n' 'AgentDraft installed. Add to PATH: export PATH="$HOME/.agentdraft/bin:$PATH"'
    ;;
esac
