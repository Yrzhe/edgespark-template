# Changelog

All notable changes to this template are documented here. Format: [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

### Added
- Share image (`/og.png`, 1200×630) with `summary_large_image` cards, and an iOS home-screen icon.

### Changed
- App icon is the Typing A mark (an A whose crossbar is a text cursor), used for the favicon, the wordmark and the viewer pages.
- Website privacy section: one responsive lock illustration that fills the content column at every width, and six equal-height feature tiles with small product demos (three-column grid on desktop; on phones an edge-to-edge row that loops automatically, stops while touched and stays still under reduced motion).
- The harness marquee plays without a visible pause control; it still pauses on hover and renders statically under reduced motion.
- TRAE is listed once as "TRAE"; the CLI installs to `~/.trae-cn` as well when that directory exists.

## [0.1.0] - 2026-11-29

### Added
- Publishing: agents publish an HTML file or folder through a deploy manifest with presigned uploads, hash-deduplicated blobs, versions at the same URL and rollback.
- Access: unlisted drafts, optional project or draft passwords, one-tap unlock links, capability-scoped subresources inside an opaque-origin sandbox, expiry that closes without deleting.
- Viewer data: `agentdraft.json` collections for comments, notes, votes, surveys and variant picks, viewer attachments with a type allowlist, fenced agent-facing exports.
- Owner dashboard at `/app` with projects, drafts, inbox, archive, settings and agent keys; owner bootstrap on first visit.
- Connect an agent: single-use setup prompt, `/install.sh`, the zero-dependency `agentdraft` CLI and skill installation for 32 named harnesses plus "Other".
- Public website with a scrolling harness row, and agent docs at `/llms.txt` generated from the same source as `/api/public/llms.txt`.
