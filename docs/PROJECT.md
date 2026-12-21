# Tulyra — project specification

## Mission
Build a global, free, privacy-conscious, accessible digital toolbox for everyday users, students, developers, designers and office workers. Optimize for useful completed tasks, repeat visits, organic discovery, sharing and community contributions, not revenue. The official brand is **Tulyra** (wordmark TULYRA; formerly the working name OmniTools). Target domain tulyra.com is not yet purchased or verified; verify the domain and trademark before public launch.

## Brand
- Name: Tulyra · Wordmark: TULYRA · Core philosophy: “Every tool. For everyone. Always free.”
- Positioning: a free, universal online toolbox for everyone.
- Personality: modern, minimal, innovative, trustworthy and global.

## Non-negotiables
- No subscriptions, paywalls, mandatory accounts, watermarks, ads or artificial daily quotas. Technical safety limits (memory, file size, time, concurrency and abuse protection) are permitted, must be disclosed, and must never be presented as upsells.
- Browser-first, no file upload by default. Optional remote operations must disclose destination, retention and processing before explicit consent. No secrets, document contents or filenames in telemetry.
- All released tools actually work. No placeholder converters, fake progress, fake metrics, fake results or indexing of unimplemented pages. Planned catalog entries are not released tools.
- Open-source intent; choose a license after reviewing dependency and codec obligations. No proprietary API key embedded in browser. No paid AI dependency by default. Optional AI only where models, quality and budget permit; never silently send private data to a model provider.
- English, Turkish and Russian initial locales; expandable message catalogs, RTL-ready architecture; no auto-generated thin translations indexed before review.

## User experience
Home: global search, universal file drop, popular tools based on real aggregate metrics (or explicitly curated), categories, recently used/favorites stored locally, privacy explanation, community feedback and public roadmap. No login required. Tool pages: concise title and explanation, precise supported formats, local/remote badge, accessible dropzone/input, settings, validation, cancellation, actual progress if measurable, real downloadable output, result preview where useful, reset, compatible next tools, shareable tool URL. Clear errors and safe limits. Responsive mobile and desktop, keyboard navigation and screen reader support, light/dark themes. Never include private user input in a shared URL by default.

## Launch gate — 20 real tools
Merge PDF; Split PDF; Extract PDF pages; Delete PDF pages; Reorder PDF pages; Rotate PDF pages; JPG to PDF; PNG to PDF; PDF to PNG; PDF to text; JPG to PNG; PNG to JPG; Resize image; Crop image; Compress JPG; Create ZIP; Extract ZIP; Word counter; JSON formatter; QR code generator.
Each must pass fixture-based integration tests, browser smoke tests and manual output inspection. Launch only these validated pages initially. Catalog remains a backlog; optional public roadmap may show planned entries clearly marked, no broken tool buttons. Expand after stable shared infrastructure and measurement. PDF editing of existing text and layout-preserving PDF to Office conversion are hard, not equivalent to overlays or plain text export; require feasibility spikes and honest quality descriptions.

## Growth and community
Canonical indexable route per released tool and locale, descriptive metadata, useful unique help/examples, accurate hreflang and sitemap, meaningful internal linking, fast loading and accessibility. No keyword stuffing, spam pages, auto-posting or invasive tracking. Track anonymous aggregate successful jobs, tool usage and error rates only after privacy review; exclude filenames/content, identifiers and IP from stored product events. Real stats only. Provide GitHub issues/templates, feedback and feature requests; use moderation/rate limits on public submissions. Allow local favorites and recents; share links to tools, not private files. Consider PWA, offline tools and typed workflows after launch. Publish to communities only in accordance with their rules. No target traffic or stars represented as achieved.

## Milestones
0: inspect repo, propose architecture and dependency feasibility, initialize design, registry, tests and CI. 1: vertical slice Merge PDF with real processing, error handling and tests. 2: 20-tool launch gate. 3: expand low-cost local tools by category. 4: heavy media/Office feasibility; optional isolated remote engine only after cost and security review. 5: opt-in AI and network features, workflow builder, PWA, community localization. Never attempt all 500 in one generation.
