# Tulyra

**Every tool. For everyone. Always free.** — a free, universal online toolbox for everyone. Its tools run in your browser and are privacy-first.
No sign-up, no ads, no watermarks, no uploads for local tools.

> **Tulyra** is the official brand name (wordmark: **TULYRA**). The target domain, tulyra.com, has not been
> purchased or verified yet, and no trademark search has been done. The GitHub repository is still named
> `OmniTools`, the project's former name (see docs/DECISIONS.md, D-013).

## Status (milestone 0 + 1)

| Area | State |
|---|---|
| Foundation: static Next.js app, design system, light/dark theme | ✅ done |
| Typed tool registry with status gates; 500-entry planned catalog kept separate | ✅ done |
| Home, all tools, 20 category pages, tool page template, roadmap, about/privacy | ✅ done |
| Global search (released tools + categories, cross-language) | ✅ done |
| English / Turkish / Russian | ✅ EN reviewed · ⚠️ TR/RU AI-translated, `noindex` until native review |
| **Merge PDF** — real, in-browser, Web Worker, cancellable | ✅ released |
| Unit, integration, browser (desktop + mobile), accessibility, offline and network-privacy tests | ✅ passing |
| Remaining 19 launch-gate tools | ⏳ next milestone |

Released tools: **1**. Planned (backlog, not available): **499**.

## Requirements

- Node.js 24 LTS (`.nvmrc`; ≥ 20.9 works for Next.js, Vitest needs 22.12+ / 24)
- npm

## Commands

```bash
npm install
npm run dev            # development server on http://localhost:3000
npm run build          # static export to ./out
npm start              # serve ./out on http://localhost:3000 (after build)
npm run lint
npm run typecheck
npm test               # unit + integration (Vitest)
npx playwright install chromium   # once
npm run test:e2e       # browser tests against ./out (run build first)
npm run check          # lint + typecheck + tests + build
npm run fixtures       # regenerate synthetic test PDFs
```

Set `NEXT_PUBLIC_SITE_URL` at build time for correct canonical URLs and sitemap once a domain exists.

## How it works

- **Static site.** `next build` produces plain files in `out/` for any static host/CDN. There is
  no application server, so no endpoint exists that could receive your files.
- **Local processing.** Merge PDF runs [pdf-lib](https://github.com/Hopding/pdf-lib) in a Web
  Worker. Cancelling terminates the worker. Files are identified by content, not file name.
- **Privacy enforced, not just promised.** A Content Security Policy restricts network
  connections to the site's own origin; an automated browser test records every request during
  a merge and fails on any off-origin request, any non-GET request, or any request body.
- **Registry.** `lib/registry/tools.ts` holds real tools; `catalog/tool-catalog.json` is the
  backlog. Planned tools have no pages, no links, and are excluded from search and the sitemap.

## Layout

```
app/(site)/[locale]/        localized pages (home, tools, tools/[slug], categories/[category], roadmap, about)
app/(root)/                 "/" language picker
components/{layout,search,tool-ui,home,ui}/
lib/{registry,i18n,search,validation,workers,storage,artifacts,privacy}/
tools/pdf/merge-pdf/        engine.ts · merge-pdf.worker.ts · MergePdfTool.tsx
messages/{en,tr,ru}.json
catalog/tool-catalog.json   500 planned tools (backlog)
tests/{unit,integration,e2e,fixtures,helpers}/
docs/                       specification + DECISIONS.md
```

## Contributing

See [AGENTS.md](AGENTS.md) for the per-tool checklist and [docs/DECISIONS.md](docs/DECISIONS.md)
for architecture decisions. Third-party licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
A license for Tulyra itself has not been chosen yet.
