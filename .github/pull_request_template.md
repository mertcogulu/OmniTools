## What and why

## Checklist
- [ ] `npm run check` passes (lint, typecheck, unit/integration tests, build)
- [ ] `npm run test:e2e` passes
- [ ] New tools follow the checklist in AGENTS.md (real output, tests with fixtures, i18n keys in every locale)
- [ ] No placeholder features; nothing marked `released` without tests
- [ ] No new network requests from local tools; privacy test still passes
- [ ] New runtime dependencies: license reviewed, `npm run notices` re-run, entry added to docs/DECISIONS.md
- [ ] Dependency changes made with npm commands only, and verified in a fresh clone with `npm ci`
