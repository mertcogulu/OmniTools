# Implementation roadmap

| Stage | Deliverables | Exit gate |
|---|---|---|
| 0 Foundation | Repo audit, minimal framework, registry schema, locales, layout/search, CI, documented dependency decisions | Build/typecheck; no fake published tools |
| 1 First vertical slice | Merge PDF end-to-end | Real merged file, page count/order tests, no file upload, accessibility/error smoke tests |
| 2 MVP | Remaining 19 tools in PROJECT.md | All 20 validated, privacy reviewed, mobile tested, released registry only |
| 3 Local expansion | Text, math, developer, QR, file, image, data tools by compatible engine groups | Per-tool done checklist; no regression |
| 4 Heavy | Media, Office, advanced PDF | Benchmarks, fidelity and licensing; optional remote worker separately approved |
| 5 Optional | OCR/AI, network, workflow builder, PWA, community | Privacy/cost feasibility, safe integration, real metrics |

Catalog phases are coarse backlog labels, not hard launch order. Start with shared engines and reuse components, never inflate count with fake pages. If two tools overlap, share the implementation and expose separate pages only when they have genuinely distinct user intent; consolidate redundant entries if quality requires. 500 is a scope target, not a requirement to publish duplicates or unsupported features. Record decisions, tests and revised scope.
