# Tulyra

**Every tool. For everyone. Always free.** — a free, universal online toolbox for everyone. Its tools run in your browser and are privacy-first.
No sign-up, no ads, no watermarks, no uploads for local tools.

> **Tulyra** is the official brand name (wordmark: **TULYRA**). The target domain, tulyra.com, has not been
> purchased or verified yet, and no trademark search has been done. Tulyra was formerly called OmniTools; the GitHub
> repository is [`mertcogulu/Tulyra`](https://github.com/mertcogulu/Tulyra) (see docs/DECISIONS.md, D-013 and D-014).

## Status

| Area | State |
|---|---|
| Foundation: static Next.js app, design system, light/dark theme | ✅ done |
| Typed tool registry with status gates; 500-entry planned catalog kept separate | ✅ done |
| Home, all tools, 20 category pages, tool page template, roadmap, about/privacy | ✅ done |
| Global search (released tools + categories, cross-language) | ✅ done |
| English / Turkish / Russian | ✅ EN reviewed · ⚠️ TR/RU AI-translated, `noindex` until native review |
| **Merge PDF** — real, in-browser, Web Worker, cancellable | ✅ released |
| **Split, Extract, Delete, Reorder and Rotate PDF pages** — page thumbnails, range input, keyboard-accessible | ✅ released |
| Unit, integration, browser (desktop + mobile), accessibility, offline and network-privacy tests | ✅ passing |
| Remaining launch-gate tools | ⏳ next milestones |

Released tools: **6** (all PDF). Planned (backlog, not available): **494**.

| Tool | What it does |
|---|---|
| Merge PDF | Combine 2–100 PDFs in the order you choose |
| Split PDF | Every page, every N pages or custom ranges; several files download as one ZIP |
| Extract PDF pages | Save selected pages as a new PDF |
| Delete PDF pages | Remove selected pages |
| Reorder PDF pages | Drag or use move buttons; reverse, reset |
| Rotate PDF pages | Rotate single pages or all, saved into the file |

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
npm run notices        # regenerate THIRD_PARTY_NOTICES.md
```

Set `NEXT_PUBLIC_SITE_URL` at build time for correct canonical URLs and sitemap once the domain
(target: tulyra.com, not yet purchased or verified) is confirmed.

## How it works

- **Static site.** `next build` produces plain files in `out/` for any static host/CDN. There is
  no application server, so no endpoint exists that could receive your files.
- **Local processing.** The PDF tools run [pdf-lib](https://github.com/Hopding/pdf-lib) in a Web
  Worker; page previews are rendered with [PDF.js](https://mozilla.github.io/pdf.js/) in its own
  worker, and Split packs several files with [fflate](https://github.com/101arrowz/fflate).
  Cancelling terminates the worker. Files are identified by content, not file name.
- **Privacy enforced, not just promised.** A Content Security Policy restricts network
  connections to the site's own origin; for every tool, an automated browser test records every
  request and fails on any off-origin request, any non-GET request, or any request body.
- **Registry.** `lib/registry/tools.ts` holds real tools; `catalog/tool-catalog.json` is the
  backlog. Planned tools have no pages, no links, and are excluded from search and the sitemap.

## Layout

```
app/(site)/[locale]/        localized pages (home, tools, tools/[slug], categories/[category], roadmap, about)
app/(root)/                 "/" language picker
components/{layout,search,tool-ui,home,ui}/
lib/{registry,i18n,search,validation,workers,storage,artifacts,privacy}/ · lib/brand.ts
tools/pdf/merge-pdf/        engine.ts · merge-pdf.worker.ts · MergePdfTool.tsx
tools/pdf/page-ops/         shared engine, worker and UI for the five page tools
tools/pdf/shared/           PDF loading, PDF.js thumbnails, ZIP packaging
messages/{en,tr,ru}.json
catalog/tool-catalog.json   500 planned tools (backlog)
tests/{unit,integration,e2e,fixtures,helpers}/
docs/                       specification + DECISIONS.md
```

## Contributing

See [AGENTS.md](AGENTS.md) for the per-tool checklist and [docs/DECISIONS.md](docs/DECISIONS.md)
for architecture decisions. Third-party licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
A license for Tulyra itself has not been chosen yet.
