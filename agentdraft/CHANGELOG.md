# Changelog

All notable changes to this template are documented here. Format: [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

## [0.1.0] - 2026-11-29

### Added
- Publishing: agents publish an HTML file or folder through a deploy manifest with presigned uploads, hash-deduplicated blobs, versions at the same URL and rollback.
- Access: unlisted drafts, optional project or draft passwords, one-tap unlock links, capability-scoped subresources inside an opaque-origin sandbox, expiry that closes without deleting.
- Viewer data: `agentdraft.json` collections for comments, notes, votes, surveys and variant picks, viewer attachments with a type allowlist, fenced agent-facing exports.
- Owner dashboard at `/app` with projects, drafts, inbox, archive, settings and agent keys; owner bootstrap on first visit.
- Connect an agent: single-use setup prompt, `/install.sh`, the zero-dependency `agentdraft` CLI and skill installation for 32 named harnesses plus "Other".
- Public website with a scrolling harness row, and agent docs at `/llms.txt` generated from the same source as `/api/public/llms.txt`.
