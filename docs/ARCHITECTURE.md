# Architecture and engineering rules

## Recommended baseline (verify versions and licenses before installation)
Next.js + React + TypeScript; static-first routing and lazy-loaded client tool modules; Tailwind CSS and accessible component primitives. Use a package manager lockfile and supported Node LTS. Prefer static/CDN deployment where feasible; decide rendering mode before implementation. No database, authentication, server queue or microservices required for MVP. IndexedDB/localStorage for non-sensitive preferences and optional local history only; never persist uploaded files by default. Web Workers for heavy CPU tasks, WASM only as needed, feature detection and clear fallback. Avoid loading all tool dependencies on home page.

Candidate engines, not mandatory commitments: pdf-lib (page manipulation), PDF.js (rendering/text extraction), browser Canvas and vetted codec adapters (images), fflate/JSZip (archives), QR encoder library, SheetJS or alternative after license/security review, Tesseract.js (OCR), FFmpeg.wasm (small media, benchmark mobile constraints). Optional isolated server worker: FFmpeg, LibreOffice, Python/FastAPI if proven necessary. Verify maintained versions, licensing, codec patent obligations, browser support and output fidelity from current primary documentation before adopting. No dependency invented by the agent.

## Suggested repository layout
```
app/[locale]/tools/[slug]/
app/[locale]/categories/[category]/
components/{layout,tool-ui,search}/
lib/{registry,artifacts,validation,privacy,i18n}/
tools/{pdf,image,archive,text,developer,...}/
workers/
messages/{en,tr,ru}.json
catalog/tool-catalog.json
tests/{unit,integration,e2e,fixtures}/
docs/
```
Adapt layout to repository/framework conventions, keep modules independently testable. Registry must distinguish planned, experimental, released and disabled; only released routes are indexable. Use stable IDs in tool-catalog.json, and validate schema, duplicate slugs and locale keys in CI. Category and processing candidate in catalog are backlog metadata, not runtime claims. Tool definition includes exact accepted MIME signatures/extensions, output types, max supported sizes, option schema, engine mode, worker entry, capabilities, errors, privacy disclosure, localization keys and test references. Engine interface accepts typed input artifacts, options, AbortSignal and progress callback; returns typed artifacts and warnings. Do not trust extensions alone. Use Blob/File where appropriate, revoke object URLs after use.

## Workflow design
Artifact types: file (Blob/File, MIME, size, safe display name), text, structured JSON, number, image, table. A workflow connects output to compatible input validated at every edge. No arbitrary code execution, cycles or implicit remote transmission. Keep workflow processing local unless an explicitly authorized remote step is necessary. Limit resource use, support cancel/reset; do not keep files after session unless requested. Universal converter detects signatures where supported, shows only verified compatible operations, no auto-upload. Batch jobs apply per-file and aggregate limits, report partial failures honestly.

## Security and resource budget
Treat all uploaded files as untrusted. Prevent ZIP path traversal, archive bombs, oversized decoded images, malformed document crashes, excessive worker memory/time and unbounded output. Sanitize filenames, DOM output and SVG; disable unsafe PDF actions and external resource loading; sandbox HTML preview without same-origin or scripts by default. CSV export should offer formula-injection-safe mode with explicit tradeoffs. Password tools require cryptographically secure RNG; AES-GCM uses a reviewed design/library, authenticated encryption, unique nonce and password KDF with documented parameters. Hash legacy algorithms labeled not for password security. JWT inspector never implies verification; verify only with explicitly selected algorithm/key and appropriate checks. Real redaction must remove recoverable underlying content and metadata, not paint a rectangle. Unlock only with known password and authorization. No password cracking. No remote public URL requests from main app without SSRF protections, allowlisted protocols, DNS/IP revalidation and blocked private/link-local/metadata networks including redirect checks. No execution of arbitrary user code on server. Add CSP and dependency scanning.

Remote service, only if justified and separately approved: isolated non-root workers, no ambient credentials, no outbound network for file conversions, resource quotas, queue/concurrency and timeout policies, encrypted transport, random job IDs and access controls, explicit upload consent, automatic deletion of inputs/outputs with documented TTL, cleanup on failure, no content logging. Cost caps and circuit breaker; disable expensive tools rather than silently charging. Do not promise universal compatibility or unlimited processing. Benchmark mobile browsers, low-memory devices, real files and large-file behavior. No deployment or billing without owner approval.

## Quality gates
Unit tests for algorithms/validation; fixture-based integration tests using public-domain or synthetic documents; E2E for desktop/mobile uploads, output download, cancellation and errors; inspect actual file signatures and output content, not just success status. Test corrupt/encrypted files, empty inputs, unsupported MIME, malicious archives, oversized files, accessibility and locale changes. For media compare streams and durations; for PDF compare page counts, extraction results and rendering; for image check dimensions and alpha; for archive compare extracted bytes. Verify that local tools make no external file-data requests using network interception. Run lint, typecheck, tests and production build. Never claim tests passed if not executed. Report unresolved failures.
