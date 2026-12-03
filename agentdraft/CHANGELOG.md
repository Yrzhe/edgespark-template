# Changelog

All notable changes to this template are documented here. Format: [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

### Added
- Share image (`/og.png`, 1200×630) with `summary_large_image` cards, and an iOS home-screen icon.
- `agentdraft access` sets, changes or removes password access on an existing draft (`agentdraft access <slug>`) or project (`--project <slug>`). The skill explains how an agent creates the password file and hands the password to the owner.

### Changed
- Agent setup is one installer command: `install.sh` takes the origin, setup code and agent ID, and puts the CLI (`agentdraft.mjs`), `SKILL.md` and a 0600 `credentials.json` together in the harness's skill folder, with a `.gitignore` that keeps the key out of synced skill repositories. The installed skill names the CLI's full path. `~/.agentdraft` and the `~/.local/bin` link are no longer used; `agentdraft update` refreshes the CLI and skill in place and replaces `agentdraft skill install`.
- App icon is the Typing A mark (an A whose crossbar is a text cursor), used for the favicon, the wordmark and the viewer pages.
- Website privacy section: one responsive lock illustration that fills the content column at every width, and six equal-height feature tiles with small product demos (three-column grid on desktop; on phones an edge-to-edge row that loops automatically, stops while touched and stays still under reduced motion).
- The harness marquee plays without a visible pause control; it still pauses on hover and renders statically under reduced motion.
- TRAE is listed once as "TRAE"; the CLI installs to `~/.trae-cn` as well when that directory exists.

### Fixed
- Publishing, viewer collections, draft and archive lists, the activity feed and draft file serving on production: joined database reads now give every column a unique name, because the production database returns rows keyed by column name and same-named columns overwrote each other.
- Sign-up closes once the owner account exists.
- The dashboard sidebar's project list no longer scrolls: long project titles end in an ellipsis instead of widening the list and showing a horizontal scrollbar.
- Password access works on production. Setting a password returned 500 because production Workers reject PBKDF2 above 100,000 iterations; hashes now use 100,000 and record the iteration count (`pbkdf2-sha256$<count>$<salt>$<digest>`).
- `agentdraft publish --draft` rejects `--title`, `--project`, `--expires`, `--access` and `--password-file` instead of ignoring them.
- The CLI rejects an option whose value is missing (`--draft --access link` no longer reads `--access` as the slug), and `agentdraft access` without a draft slug or `--project` says what it needs.
- Viewer comments, answers and picks save from iPhone Safari: the draft content policy names the site's origin next to `'self'` and allows `connect-src`, because WebKit did not match `'self'` for requests from the sandboxed draft page.

## [0.1.0] - 2026-11-29

### Added
- Publishing: agents publish an HTML file or folder through a deploy manifest with presigned uploads, hash-deduplicated blobs, versions at the same URL and rollback.
- Access: unlisted drafts, optional project or draft passwords, one-tap unlock links, capability-scoped subresources inside an opaque-origin sandbox, expiry that closes without deleting.
- Viewer data: `agentdraft.json` collections for comments, notes, votes, surveys and variant picks, viewer attachments with a type allowlist, fenced agent-facing exports.
- Owner dashboard at `/app` with projects, drafts, inbox, archive, settings and agent keys; owner bootstrap on first visit.
- Connect an agent: single-use setup prompt, `/install.sh`, the zero-dependency `agentdraft` CLI and skill installation for 32 named harnesses plus "Other".
- Public website with a scrolling harness row, and agent docs at `/llms.txt` generated from the same source as `/api/public/llms.txt`.
