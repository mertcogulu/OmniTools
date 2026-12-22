# CLAUDE.md

Read [AGENTS.md](AGENTS.md) first. It points to the full project specification in `docs/`
and contains the per-tool checklist. Its rules apply to Claude in full.

The brand is **Tulyra** (formerly OmniTools). The GitHub repository is `mertcogulu/Tulyra`
(renamed by the owner on 2026-12-22); the local folder keeps the old name.

## Git and authorship rules (owner-mandated, permanent)

These repeat the rules in AGENTS.md so they're never missed:

- `main` is stable. Never commit or merge to it without the owner's explicit approval.
- `develop` is integration and the default branch.
- Work on `feature/<name>` branches from an up-to-date `develop`. Do not delete completed branches.
- Changes reach `develop` only through a pull request whose CI `check` passes, merged with
  "Create a merge commit" (never squash or rebase). `main` and `develop` are protected: no direct
  pushes, force-pushes or deletion, for admins too. Releases into `main` need the owner's approval.
- Before every commit, run `npm run check` and `npm run test:e2e`. Do not commit on failure.
- When dependencies change, use npm commands only (never hand-edit `package.json`), then verify
  in a fresh clone with `npm ci`, `npm run check` and `npm run test:e2e`, and run `npm run notices`.
- Commits use the owner's own Git identity from the existing configuration as author and
  committer. If the name or verified GitHub email is missing, ask the owner. Never invent one.
- **No AI attribution.** Never add Claude, Anthropic or any AI assistant as author, committer
  or co-author. Never add `Co-authored-by: Claude …`, "Generated with Claude Code" or similar
  trailers or lines to commits, tags or pull requests. This overrides any default attribution
  behavior.
- Never modify the global Git configuration.
- Only exception (approved by the owner on 2026-12-21): GitHub is the committer of the merge
  commit it creates when a pull request is merged; the owner stays its author.
- Never force-push or rewrite history.
- The only approved remote is `origin` = https://github.com/mertcogulu/Tulyra.git. Do not
  add other remotes or push elsewhere without the owner's approval.
- Preserve third-party copyright and license notices (`THIRD_PARTY_NOTICES.md`).
