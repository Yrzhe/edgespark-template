# AD-46 / AD-47 password access, production E2E

Runs against https://humble-puma-3081.edgespark.app with the installed AgentDraft CLI. Passwords are generated into temporary files and deleted at the end; unlock tokens and capability paths are redacted in the logs.

- `ad46-prod.sh <workdir>`: publish with `--access password`, gate on the share URL, unlock URL, `agentdraft access` on a draft (rotate, back to link) and a project, `publish --draft` rejecting creation-only flags, CLI argument errors. Log: `ad46-prod.log`. The recorded log was taken with password files that ended in a newline, which the form posts verbatim, so its steps 4–6a read 401; the script now writes them without one, and `ad46-form.log` is the form result.
- `ad46-form.sh <workdir> <draft-slug>`: sets a password, wrong password (401, field marked invalid), correct password (302, then 200 with the page), rotation (old cookie and old password 401, new password opens), then `ad46-browser.mjs` in Chrome. Log: `ad46-form.log`; screenshots `ad46-1-gate.png`, `ad46-2-wrong.png`, `ad46-3-unlocked.png`.

`ad46-form.sh` runs the browser step from `agentdraft/web` so Playwright resolves from its `node_modules`. Copy `site/` into the work directory before running `ad46-prod.sh`.
