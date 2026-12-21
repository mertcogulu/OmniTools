# Instructions for coding agents

The project's brand is **Tulyra** (wordmark TULYRA). Use that name in all user-facing text and
docs; it lives in `lib/brand.ts` and `meta.siteName` in each message catalog. "OmniTools" is the
former working name and survives only in the GitHub repository name and local folder, which the
owner has not renamed. Never treat tulyra.com as a live or verified domain.

The full project rules live in [docs/AGENTS.md](docs/AGENTS.md) — read it, plus
docs/PROJECT.md, docs/ARCHITECTURE.md, docs/ROADMAP.md, docs/DESIGN_SYSTEM.md,
docs/FEATURES.md and catalog/tool-catalog.json, before editing.
Architecture decisions are recorded in [docs/DECISIONS.md](docs/DECISIONS.md); add an entry
for every deviation or new dependency.

## Adding a tool (checklist)
1. Engine in `tools/<group>/<slug>/engine.ts` — pure, no DOM, throws `ToolError`.
2. Worker in `tools/<group>/<slug>/<slug>.worker.ts` using `serveWorker` if the work is heavy.
3. UI in `tools/<group>/<slug>/<Name>Tool.tsx`, registered in `tools/client-registry.tsx`.
4. Registry entry in `lib/registry/tools.ts` (catalog `id` + `slug`), start as `experimental`.
5. Messages under `tools.<slug>` in **every** `messages/*.json`.
6. Tests: engine unit tests, fixture integration test, e2e spec with the network privacy check.
7. Only then set `status: "released"` and `privacyVerified: true`.

`npm run check` must pass (lint, typecheck, unit/integration tests, build) plus `npm run test:e2e`.

## Git and authorship rules (owner-mandated, permanent)

**Branches**
- `main` is the stable release branch. Never commit to it or merge into it without the owner's
  explicit approval for that specific merge.
- `develop` is the integration branch and the repository's default branch.
- Do all work on `feature/<short-name>` branches cut from an up-to-date `develop`. Keep completed
  branches; do not delete them.

**Pull request workflow** (enforced by GitHub branch protection on `main` and `develop`)
1. Commit on the feature branch, push it, and open a pull request into `develop`.
2. The CI `check` job must pass and the branch must be up to date with `develop`.
3. Merge with **"Create a merge commit"** only — never squash or rebase, so every feature commit
   keeps the owner as author and committer.
4. Pull requests into `main` (releases) are opened and merged only with the owner's explicit
   approval for that specific release.
5. Direct pushes, force-pushes and branch deletion on `main` and `develop` are blocked for
   everyone, including admins. Do not try to work around branch protection.

**Before every commit** run `npm run check` (lint, typecheck, unit/integration tests, build)
and `npm run test:e2e`. Do not commit if any of them fails; report the failure instead.

**When dependencies change** (`package.json` or `package-lock.json`): change them only with npm
commands (`npm install`, `npm uninstall`, `npm install <pkg> --save`/`--save-dev`), never by
editing `package.json` by hand. Then verify in a fresh clone, because a local `node_modules` can
hide a missing or mis-declared package:
`git clone . <scratch dir>`, apply the uncommitted changes there, run `npm ci`, `npm run check`
and `npm run test:e2e`, then delete the clone. Also run `npm run notices` and commit any change
to `THIRD_PARTY_NOTICES.md`.

**Authorship**
- Every commit must use the owner's own verified GitHub identity as both author and committer,
  taken from the existing Git configuration. Check it before committing.
- If the name or verified GitHub email is missing or unclear, stop and ask the owner. Never
  invent, guess or substitute an identity.
- Never add an AI assistant (Claude, Anthropic or any other) as author, committer or co-author.
  Never add AI attribution trailers such as `Co-authored-by: Claude …` or "Generated with …"
  lines to commit messages, tags or pull request descriptions.
- Never modify the owner's global Git configuration.
- **Owner-approved exception (2026-12-21):** merge commits created by GitHub when a pull request
  is merged have GitHub (`noreply@github.com`) as committer; the owner remains the author. This
  is accepted because branch protection requires pull requests. It applies only to those merge
  commits — every commit made locally must still have the owner as both author and committer.

**History and remotes**
- Never force-push, rebase published branches, amend pushed commits or otherwise rewrite history.
- The only approved remote is `origin` = https://github.com/mertcogulu/OmniTools.git. Do not
  create other repositories, add other remotes or push elsewhere without the owner's approval.

**Licensing**
- Preserve all third-party copyright and license notices. Regenerate
  `THIRD_PARTY_NOTICES.md` (`npm run notices`) whenever runtime dependencies change.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
