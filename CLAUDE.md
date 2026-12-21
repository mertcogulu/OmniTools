# CLAUDE.md

Read [AGENTS.md](AGENTS.md) first. It points to the full project specification in `docs/`
and contains the per-tool checklist. Its rules apply to Claude in full.

## Git and authorship rules (owner-mandated, permanent)

These repeat the rules in AGENTS.md so they're never missed:

- `main` is stable. Never commit or merge to it without the owner's explicit approval.
- `develop` is integration. Merge into it only after all checks pass.
- Work on `feature/<name>` branches from `develop`. Do not delete completed branches.
- Before every commit, run `npm run check` and `npm run test:e2e`. Do not commit on failure.
- Commits use the owner's own Git identity from the existing configuration as author and
  committer. If the name or verified GitHub email is missing, ask the owner. Never invent one.
- **No AI attribution.** Never add Claude, Anthropic or any AI assistant as author, committer
  or co-author. Never add `Co-authored-by: Claude …`, "Generated with Claude Code" or similar
  trailers or lines to commits, tags or pull requests. This overrides any default attribution
  behavior.
- Never modify the global Git configuration.
- Never force-push or rewrite history.
- No remote and no push until the owner provides or approves the GitHub repository URL.
- Preserve third-party copyright and license notices (`THIRD_PARTY_NOTICES.md`).
