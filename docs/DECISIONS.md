# Decision log

Decisions are reversible unless stated. Each records what was chosen, why, and
what would change it. Dates are absolute.

## D-001 — Static export, no application server (2026-12-21)
**Chosen:** Next.js 16.5 App Router with `output: "export"`, `trailingSlash: true`.
Every page is prerendered; the site is plain HTML/CSS/JS deployable to any static host/CDN.
**Why:** PROJECT.md asks for browser-first processing, minimal infrastructure cost and no
backend for the MVP. With no server, our code physically cannot receive file uploads.
**Trade-offs:** no request-time features (Accept-Language redirects, headers, middleware/proxy,
ISR). `/` therefore picks a language in the browser (links as no-JS fallback), and security
headers are delivered via a `<meta>` CSP plus `public/_headers` for hosts that support it.
**Revisit if:** an approved remote engine (milestone 4) requires server routes.

## D-002 — pdf-lib 1.17.1 for PDF page manipulation (2026-12-21)
**Chosen:** `pdf-lib@1.17.1` (MIT), run inside a dedicated Web Worker.
**Why:** mature, dependency-light, pure JS (no WASM), ~40M weekly npm downloads, API covers
merge/split/reorder/rotate/delete — i.e. 6 of the 20 launch tools.
**Risk:** upstream has had no release since 2021. The maintained fork `@cantoo/pdf-lib`
(MIT, v2.11, ~4M weekly) is API-compatible and is the fallback if a blocking bug appears;
it was not chosen now because it is much larger (26 MB unpacked, extra HTML/colour deps).
**Known behaviour:** pdf-lib's `EncryptedPDFError` is ES5-compiled and fails `instanceof`;
we load with `ignoreEncryption: true` and reject when `doc.isEncrypted`.

## D-003 — Registry vs. catalog separation (2026-12-21)
`lib/registry/tools.ts` lists tools with real code and a `status`
(`planned | experimental | released | disabled`). `catalog/tool-catalog.json` (500 entries)
is backlog only. Only `released` tools are listed, searched, put in the sitemap or indexed;
`experimental` tools are routable but `noindex`. Planned tools have **no route** and appear only
as plain text (no links/buttons) on category and roadmap pages. A unit test enforces the
release gate: messages in every locale, declared test files exist (incl. an e2e spec),
`privacyVerified` for local tools.

## D-004 — In-house i18n; unreviewed locales are noindex (2026-12-21)
**Chosen:** typed JSON dictionaries (`messages/{en,tr,ru}.json`) imported in Server Components,
`Intl.PluralRules` for plurals (Russian one/few/many), locale-prefixed routes `/en /tr /ru`.
Client components receive only `common` + their own tool's messages.
**Why:** static export cannot use middleware-based i18n libraries; the needs are small and a
typed object gives compile-time key checking. `next-intl` remains an option if ICU
message syntax becomes necessary.
**Indexing:** PROJECT.md forbids indexing unreviewed translations. TR and RU were written by
the AI agent and are marked `reviewed: false` in `lib/i18n/config.ts`: fully usable,
but `noindex`, excluded from sitemap/hreflang, and flagged in the footer until a native
speaker reviews them and flips the flag.

## D-005 — Web Worker per tool, cancellation by termination (2026-12-21)
Heavy work runs in a module worker (`new Worker(new URL(...), { type: "module" })`, bundled by
Turbopack). `WorkerClient` gives a typed promise RPC with progress events. **Cancel terminates
the worker** (the only way to stop a busy synchronous parser) and a fresh worker is created on
the next call. The worker is started when the tool mounts so its code is downloaded up-front —
the tool keeps working if the connection drops (verified by an offline e2e test). Main-thread
fallback via dynamic import if `Worker` is unavailable.

## D-006 — Files identified by content, not name (2026-12-21)
`lib/validation/signatures.ts` sniffs magic bytes from the first 1 KB. A PNG renamed `.pdf` is
rejected as "not a PDF". The PDF header is accepted anywhere in the first 1024 bytes, matching
mainstream readers.

## D-007 — CSP with `connect-src 'self'` (2026-12-21)
Production pages carry a CSP meta tag; the important directive is `connect-src 'self'`, which
blocks any script (including a compromised dependency) from sending data to another origin.
`script-src` still needs `'unsafe-inline'` because Next.js static export emits inline
hydration scripts without per-request nonces. **Follow-up:** compute SHA-256 hashes of inline
scripts after build and replace `'unsafe-inline'`.

## D-008 — Safety limits for Merge PDF (2026-12-21)
2–100 files, ≤200 MB each, ≤500 MB total. pdf-lib holds whole documents in memory; these caps
are conservative for desktop and **not yet benchmarked on low-memory mobile devices** (tracked
as a limitation). They are shown on the page as technical limits, never as quotas.

## D-009 — Testing stack (2026-12-21)
Vitest 5 (unit + integration, Node) and Playwright 1.66 (Chromium desktop + Pixel 7 emulation)
against the built static export. Merged output is verified with **PDF.js** (`pdfjs-dist`,
Apache-2.0, dev-only) — an independent parser — by reading back unique per-page text labels
and page widths. Accessibility is checked with `@axe-core/playwright` (MPL-2.0, dev-only)
for WCAG 2.0/2.1/2.2 A/AA serious+critical rules. This is automated checking, not a WCAG audit.

## D-010 — No web fonts, no analytics (2026-12-21)
System font stack (covers Latin-extended and Cyrillic) — no third-party font requests.
No analytics at all for now; any future aggregate metrics need a privacy review first.

## D-011 — PDF page tools share one engine, worker and UI (2026-12-21)
Split, Extract, Delete, Reorder and Rotate PDF (T002–T006) use one pdf-lib engine
(`tools/pdf/page-ops/`), one Web Worker and one page-grid component with a per-tool mode.
Extract, Delete, Reorder and Split copy pages into a new document (bookmarks and fillable forms
can't follow single pages; a warning says so, as in Merge). Rotate edits the original in place,
so nothing is lost. Limits: one file, ≤200 MB (same unbenchmarked caveat as D-008).

## D-012 — PDF.js for page previews; fflate for ZIP output (2026-12-21)
`pdfjs-dist` moves from a dev-only verifier to a runtime dependency (Apache-2.0) to render page
thumbnails. It runs in its own worker and is given **no asset URLs** (no wasm, CMaps or standard
fonts): it makes no network requests, works offline, and needs no CSP change (`wasm-unsafe-eval`
is not granted). Cost: non-embedded fonts and some image codecs may preview imperfectly; the
output file is unaffected because pdf-lib, not PDF.js, writes it. If previews fail, the tool
still works without them. Thumbnails are kept as small JPEG object URLs, not canvases, to bound
memory on long documents. Split packages several outputs with `fflate` 0.8.4 (MIT), storing
entries uncompressed (PDFs are already compressed).

## D-013 — Rebrand from OmniTools to Tulyra (2026-12-21)
The owner renamed the project to **Tulyra** (wordmark **TULYRA**; philosophy "Every tool. For
everyone. Always free."). All user-facing text, metadata, docs and package metadata use the new
name; `lib/brand.ts` holds it, and a unit test keeps every catalog's `meta.siteName` equal to it
and free of the old name. The wordmark is the name uppercased with CSS, so screen readers say
"Tulyra". The ring logo mark and favicon carry no lettering and are unchanged. Browser storage
keys moved from `omnitools:*` to `tulyra:*` without migration: the site was never deployed, so
no real visitor has saved preferences. Generated PDFs now name Tulyra as producer.
**Not changed (pending the owner's approval):** the GitHub repository and `origin` URL
(`mertcogulu/OmniTools`), the local folder name, and the original zip name in `.gitignore`.
tulyra.com is the *intended* domain only: not purchased or verified, so canonical URLs still come
from `NEXT_PUBLIC_SITE_URL`.

## D-014 — GitHub repository renamed to Tulyra (2026-12-22)
The owner renamed the GitHub repository from `mertcogulu/OmniTools` to `mertcogulu/Tulyra` and
approved updating the remote. The only approved remote is now `origin` =
https://github.com/mertcogulu/Tulyra.git (AGENTS.md, CLAUDE.md). GitHub redirects the old URL,
but that redirect is not permanent, so every clone should point at the new URL:
`git remote set-url origin https://github.com/mertcogulu/Tulyra.git`. Branch protection and the
default branch (`develop`) carried over unchanged. This supersedes the repository part of D-013's
"not changed" list; the local folder name and the original zip name in `.gitignore` still keep the
old name.

## D-015 — PDF conversions and images to PDF; PDF.js data files served locally (2026-12-22)
**PDF to PNG and PDF to text** reuse the single-file page tool (thumbnails, page selection) and
run on PDF.js, which both draws and reads pages; pdf-lib still validates the file first, so
password-protected and damaged PDFs get the same messages as the other PDF tools. Rendering
happens on the main thread (PDF.js parses in its worker), one page at a time, with cancellation
between pages. Pages are rendered at 72/150/300 DPI; a page whose canvas would exceed what every
supported browser can allocate (16.7 MP, 16 384 px per side, the iOS Safari limits) is scaled
down and the result says so. Several PNGs are zipped (fflate, stored). Text is joined in PDF.js
content order with its end-of-line marks; there is no layout reconstruction and no OCR, and a
PDF without text gets an explicit notice.
**JPG to PDF and PNG to PDF** share one engine on pdf-lib: JPEGs are embedded byte-for-byte
(DCTDecode, no recompression), PNGs losslessly with alpha as a soft mask. pdf-lib ignores EXIF
orientation, so each image is drawn with its own matrix; an integration test renders the output
with PDF.js to check a sideways phone photo comes out upright. Images are placed at 96 DPI
natural size, scaled down (never up) to fit A4/Letter inside the margin. PNGs above 50 MP are
refused because pdf-lib decodes them to RGBA in memory. Formats are checked by content: each
page accepts only its own format, and new error codes say so (`wrong_format`, `corrupt_image`,
`image_too_large`). JPEG/PNG fixtures come from tiny encoders in `scripts/lib/`, no new
dependency.
**PDF.js data files.** This partly supersedes D-012: PDF.js now gets URLs for its CMaps and
standard fonts, pointing at this site's own copies in `public/vendor/pdfjs/` (copied from
`pdfjs-dist` by `scripts/copy-pdfjs-assets.mjs` before `dev`/`build`, git-ignored). Without the
CMaps, text in PDFs using predefined CJK encodings can't be read at all (a fixture proves it).
They are fetched only when a document needs them and only from this origin (CSP `connect-src
'self'` unchanged; tests assert no off-origin request). Licenses: CMaps (Adobe, BSD-3-Clause)
and Foxit fonts (BSD-style) are listed in THIRD_PARTY_NOTICES.md. **Pending the owner's review:**
the Liberation Sans fonts (GPL-2.0 with font exception) are *not* copied, so PDF.js uses system
fonts for non-embedded Helvetica/Arial, as before.

## D-016 — Image tools on the browser's own codecs (2026-12-22)
JPG to PNG, PNG to JPG, Resize, Crop and Compress JPG share one engine (`tools/image/shared`)
that decodes with `createImageBitmap` (EXIF orientation applied) and encodes with
`OffscreenCanvas.convertToBlob` in a worker, falling back to the main thread where workers can't
draw. No codec library is added: browsers already ship well-tested JPEG/PNG/WebP codecs, which
keeps the download small. Consequences, all disclosed in the UI: output contains only pixels
(EXIF, including GPS, is not copied — a privacy plus, but camera details are lost); JPEG output
quality follows the browser's encoder, so byte sizes differ between browsers; transparent areas
become a chosen background colour in JPEG. Compress JPG keeps the original when re-encoding
would not make it smaller. Large downscales halve in steps to avoid aliasing. Limits: input up to
100 MP, output up to 16.7 MP and 16 384 px per side (iOS Safari canvas limits); larger targets
are blocked before running. A WASM encoder (e.g. MozJPEG) could compress further and is a
candidate for later; it would need a CSP change (`wasm-unsafe-eval`) and its own decision.

## D-017 — ZIP tools: own reader, fflate writer, any-file input (2026-12-22)
**Create ZIP** streams files through fflate's `Zip` in the archive worker (1 MB chunks, one file
at a time), keeps folder paths (folder button via `webkitdirectory`, dropped folders via
`webkitGetAsEntry`) and modification dates, and stores already-compressed formats (photos,
video, archives, Office files) instead of deflating them. fflate writes no ZIP64, so input is
capped at 2 GB and 10 000 files. The registry gains an input kind `"any"`; the home-page drop
offers such tools for every file, after the tools for the detected kinds.
**Extract ZIP** uses our own central-directory reader (`tools/archive/zip-reader.ts`) instead
of fflate's `unzip`, because archives come from strangers and we need checks fflate doesn't
expose: entries are listed without inflating; inflation stops as soon as an entry exceeds its
declared size (zip bombs); every CRC-32 is verified; paths are sanitised so `../`, absolute and
drive paths can't escape; encrypted entries and methods other than store/deflate are reported,
not attempted; non-UTF-8 names are read as code page 437 like Windows Explorer; ZIP64 and
prepended data (self-extractors) are handled. fflate still does the inflating. The archive stays
in the worker (≤ 1 GB) and files are extracted one at a time (≤ 1 GB each). "Save all to a
folder" uses the File System Access API where it exists (Chromium); elsewhere files are
downloaded one by one, and the page says so. Password-protected ZIPs are not offered when
creating: classic ZipCrypto is weak, and AES needs a separate decision.

## D-018 — Text input tools: word counter, JSON formatter, QR code generator (2026-12-22)
Tools whose input is typed text get a second input spec, `{ type: "text", maxChars }`, next to
the file spec; a tool can also produce an on-page report (`{ type: "report" }`) instead of a file.
The tool page shows "Text you type or paste" and a character limit for them, and the privacy text
speaks of text, not files. Text files can still be opened (≤ 10 MB, UTF-8 or UTF-16 with BOM;
binary files are refused).

**Word counter** uses `Intl.Segmenter` (words, graphemes, sentences), so languages without spaces
and emoji are counted correctly; reading time 230 wpm, speaking 140 wpm.

**JSON formatter** uses its own strict RFC 8259 parser instead of `JSON.parse`, because
`JSON.parse` rounds integers above 2^53, rewrites number spellings (`1.50` → `1.5`), silently
drops duplicate keys and reports errors without reliable line and column. Scalars are kept as
written; duplicate keys are kept and listed; nesting is limited to 1,000 levels.

**QR code generator** uses qrcode-generator 2.0.4 (MIT, no dependencies) with its byte
conversion replaced by UTF-8, so Turkish, Cyrillic and emoji scan correctly. It was chosen over
`qrcode` (larger, Node-oriented dependencies). Output is a crisp SVG and a PNG with whole-pixel
modules; contrast and inverted-colour warnings protect scannability. Codes are static: content is
in the code, with no redirect or tracking. jsQR 1.4.0 (Apache-2.0) is a **dev dependency only**:
tests decode every generated code with it, independently of the generator. The package ships no
LICENSE file, so `generate-notices.mjs` takes the copyright from its source header and appends
the MIT text.

## D-019 — Text transform tools share one engine and screen (2026-12-22)
Stage 3 starts with ten text tools on one pure engine (`tools/text/transform.ts`) and one
screen (`TextTransformTool`): UPPERCASE, lowercase, Title Case, Sentence case, remove duplicate
lines, sort lines, reverse lines, shuffle lines, remove empty lines and normalize whitespace.
Each keeps its own page because people look for each by name; options differ per page.

- Letter case uses `toLocaleUpperCase`/`toLocaleLowerCase` with "tr" when Turkish letter rules
  are on (default on the Turkish site), so i ↔ İ and ı ↔ I are correct.
- "Keep words in capitals" protects acronyms, but not when most words are in capitals: that text
  is shouting, and the tool exists to fix it.
- Sentence starts are found with an explicit rule (start of text, after . ! ? … plus space, after
  a blank line), not `Intl.Segmenter` sentences, which don't break before a lowercase word.
- Sorting uses `Intl.Collator` (language alphabet, numeric option); blank lines go last; the sort
  is stable. Shuffling is Fisher–Yates with rejection-sampled `crypto.getRandomValues`.
- Line endings (CRLF/LF) and a final line break are kept. Normalization keeps U+200D so emoji
  sequences survive.
- Remaining Text backlog items (counters T202–T205) overlap the word counter; they will get
  pages only with distinct intent and must not duplicate content.

## D-020 — Developer tools: JSON modes, UUIDs, timestamps, generator input (2026-12-22)
**JSON validator** and **JSON minifier** are modes of the JSON formatter screen on the same strict
parser (D-018), with their own pages because people search for each task by name. The validator
shows validity, the exact error position and a structure summary (root type, value count, nesting
depth) without an output; the minifier starts in minify style and shows the size before and after.

**UUID generator** makes RFC 9562 version 4 and version 7 UUIDs from `crypto.getRandomValues`.
Within one millisecond, version 7 uses the 12-bit `rand_a` field as a counter (method 1) and moves
to the next millisecond when it overflows, so a batch is strictly increasing. Up to 10,000 at once.
Generators have no input, so the registry has a third input kind, `{ type: "none", maxCount }`;
the tool page then says "Nothing to upload: settings only" and states the count limit.

**Unix timestamp converter** keeps time as nanoseconds in a `BigInt`, so microsecond and
nanosecond timestamps convert without losing digits. The unit is guessed from the digit count
(10/13/16/19) and can be set by hand. Dates are accepted only as ISO 8601 (no `Date.parse`, whose
non-ISO behaviour differs between browsers); a date without a zone is read as UTC, and the page
says so. Display uses `Intl.DateTimeFormat` in any IANA time zone and `Intl.RelativeTimeFormat`.
BigInt values are written as `BigInt("…")` because the TypeScript target predates BigInt literals.

## D-021 — Five more text tools on the transform engine (2026-12-22)
Find and replace, Remove HTML tags, Remove accents, Unicode normalizer and Add line numbers are
new modes of `transformText` and the shared `TextTransformTool` screen (D-019).

- **Find and replace** searches literally: the search text is escaped before it becomes a
  pattern, so no input can cause catastrophic backtracking on the main thread, which runs on every
  keystroke. Whole words use Unicode-aware look-arounds (`\p{L}\p{N}_`), so Turkish and Russian
  words work. The replacement is inserted literally (`$&` is not special). Regular expressions
  belong in the planned regex tester, which needs a worker with a time limit.
- **Remove HTML tags** never builds a document: no `DOMParser` or `innerHTML`, only string rules,
  so pasted HTML cannot run scripts or load resources. Script, style, head, template and
  noscript contents and comments are dropped. Paragraph-level closers and double `<br>` give a
  blank line, other block edges one line break. Numeric entities and about 40 common named ones
  are decoded; rarer names stay as written rather than shipping the full 2,000-entry table.
- **Remove accents** decomposes (NFD), drops combining marks only after Latin and Greek letters,
  and recomposes. In Cyrillic, й and ё are letters of their own and stay. An option maps letters
  without marks (ı, ß, ø, ł, đ, æ, œ…) to plain Latin.
- **Unicode normalizer** is `String.prototype.normalize` with the four forms explained in the UI.
- **Add line numbers**: start, style (". ", ") ", ": ", " - ", tab, space), zero padding to the
  widest number, optional skipping of empty lines.

## D-022 — Encoders and decoders (2026-12-22)
Base64, URL and HTML entity encoders and decoders (Security & Privacy) are six more modes of the
shared text transform engine and screen. The engine result gained an `error` code, shown as an
alert with copy, download and "use as input" disabled.

- **Base64** works on UTF-8 bytes (`TextEncoder`, `TextDecoder` with `fatal: true`), so text in
  any language round-trips, and decoded binary data is reported instead of shown as garbage.
  Decoding accepts standard and URL-safe alphabets, missing padding, whitespace and `data:` URLs.
- **URL** encoding uses `encodeURIComponent` (one value) or `encodeURI` (whole address); `+` for
  spaces only in form encoding. Decoding reads `+` as a space by default (query strings), with an
  option to turn that off; malformed `%` sequences and lone surrogates are errors.
- **HTML entity decoding** uses the browser's own decoder, which knows all 2,000+ named
  references and the legacy no-semicolon forms, instead of shipping a table: the text is assigned
  to a `<textarea>` created in an inert `DOMParser` document. Textarea content is parsed as RCDATA,
  so no element is ever created, and the document has no browsing context, so nothing can run or
  load either way (verified by an e2e test with an `<img onerror>` payload). Unit tests use the
  built-in common-entity table through the same injectable `htmlDecoder` option.

## D-023 — Hash tools: SHA via Web Crypto, own MD5, files in a worker (2026-12-22)
SHA-256, SHA-512, SHA-1 and MD5 share one screen (`tools/security/HashTool.tsx`). The catalog
calls them text hashes, but checksums are mostly needed for files, so each page hashes either
typed text (UTF-8, exactly as typed, live) or any file up to 1 GB. A compare field accepts the
expected hash as hex (any case, spaces, a `sha256:` prefix) or Base64.

- SHA-1/256/512 use `crypto.subtle.digest`, which needs the whole input, hence the 1 GB limit.
- MD5 is not in Web Crypto, so it is implemented from RFC 1321 as an incremental hasher with
  constant memory, checked against the RFC's test suite and Node's `crypto` in e2e. Its 64
  constants are written out rather than computed with `Math.sin`, which browsers need not round
  identically.
- Files are hashed in a worker (8 MB slices with progress for MD5), so the page stays responsive;
  changing the file or source cancels the work by terminating the worker.
- The MD5 and SHA-1 pages carry a prominent warning that they are broken for security and should
  only be used to compare with existing checksums.

## D-024 — Random generators use only crypto.getRandomValues (2026-12-22)
Password generator, random number generator, random name picker and random team generator share
`tools/random/random.ts`. Every draw comes from `crypto.getRandomValues` with rejection sampling
(`randomBelow`, up to 2^53), never `Math.random`, so results are uniform and unpredictable; a
chi-square unit test guards against bias.

- Passwords include at least one character from every chosen set (then a shuffle), with an
  optional look-alike filter (`I l 1 O 0 o |`). The entropy shown is length × log2(pool), a slight
  upper bound because of the guarantee; strength labels at 40/60/80 bits.
- Unique numbers use a partial Fisher–Yates when the draw covers over half the range, otherwise a
  set; ranges are limited to safe integers.
- Names are one per line, or comma-separated when the list is a single line. Duplicated lines
  are separate entries. Teams differ in size by at most one, and which teams get the extra members
  is random.
- Passphrases (T346) are left for later: they need a word list whose licence must be reviewed.

## D-025 — Unit converters and the "values" input kind (2026-12-22)
Eleven converters (length, area, volume, mass, temperature, speed, pressure, energy, power,
angle, data size) share `tools/units/units.ts` and one screen. They introduce a fourth input kind,
`{ type: "values" }`, for calculators: the page says "numbers you type", uses its own privacy
text, and states the precision limit (double precision, about 15 digits) instead of size limits.

- Every factor is the exact legal definition (international yard and pound of 1959, US gallon
  = 231 in³, imperial gallon = 4.54609 L, IT BTU, thermochemical calorie, standard gravity for
  psi, ft·lbf and hp). Conventional values are marked (mmHg, inHg). Temperature goes through
  kelvin; values below absolute zero are refused.
- Numbers may be typed with a comma or a point as the decimal mark: the last of the two is the
  decimal separator. Results are shown to 12 significant digits (scientific notation beyond
  10^15 or below 10^-6); copying gives plain digits.
- Unit names live in `common.units` per locale; a unit test keeps them in step with the engine.

## D-026 — Math calculators: exact integers on BigInt (2026-12-22)
Percentage, percentage change, GCD, LCM, prime checker and prime factorization. The `values`
input kind now carries `precision`: "double" for ordinary numbers (about 15 significant digits),
"exact" for whole-number tools, so the tool page states the right limit.

- Whole-number tools use BigInt and accept grouping spaces, `_` and `'`. GCD and LCM take up to
  1,000 numbers of up to 1,000 digits; Euclid's steps are shown for two numbers.
- Primality is deterministic Miller–Rabin with the first 13 prime bases, proven exact below
  3.3 × 10^24; inputs are limited to below 10^24 so every answer is certain. Factorization uses
  trial division by primes up to 10,000 and Pollard–Brent; the worst case (two 12-digit primes)
  takes about 0.3 s, so results are computed live with a deferred value.
- Test expectations for large values were checked independently in Python.

## D-027 — Finance calculators and locale-aware number input (2026-12-22)
Discount, VAT, tip, bill splitter, loan payment and compound interest are described as data
(fields in, labelled outputs out, optional table or share list) and rendered by one component,
`tools/finance/Calculator.tsx`.

- No currency and no tax rate is assumed: rates differ by country and change, so the user enters
  them. Money is shown with two decimals, rounded half away from zero.
- The bill splitter works in whole cents so the shares add up exactly; leftover cents go one each.
- Loans use the annuity formula with the last payment absorbing rounding; the schedule (up to 600
  months) downloads as CSV. Compound interest compounds n times a year at the nominal rate, with
  monthly deposits at the end of each month. Results were checked against textbook values.
- Number input became locale-aware: with a single "," or ".", it is a thousands separator only
  if the page's locale uses it as one and the digits form exact groups of three ("1.180" is 1180
  in Turkish, "1,180" is 1180 in English); otherwise it is the decimal mark. Applies to the unit
  converters and percentage tools too.
- The dark-theme e2e test now retries the click until hydration, like the search shortcut test.

## D-028 — Date calculators on plain calendar days (2026-12-22)
Age, date difference, add to a date and business days use `tools/dates/dates.ts`, which treats
dates as whole days counted from 1970-01-01 in UTC. No time zone or daylight-saving change can
shift a result by a day; "today" is read from the user's own clock. Years 1 to 9999, Gregorian.

- Years/months/days are counted the way people count ages: whole months while they fit, then
  days. Adding months clamps to the month's end (31 January + 1 month = 28/29 February), and the
  UI says so; a 29 February birthday is reached on 28 February in common years.
- Business days: three weekend patterns (Saturday–Sunday, Friday–Saturday, Sunday) and a holiday
  list the user types. No public holidays are built in: they differ by country and year and
  (for religious holidays) move every year, so shipping a list would go stale or mislead.
- A third `values` precision, "calendar", gives date tools their own limits text.
- Expected values in tests were cross-checked with Python's datetime.

## D-029 — Regex tester and diff tools (2026-12-22)
**Regex tester** runs patterns with the browser's own JavaScript engine, so results are exactly
what the pattern does in JavaScript (the page says other flavours differ). Patterns are compiled
on the page (syntax errors shown at once) and run in a worker; after 2 seconds the worker is
terminated, so catastrophic backtracking such as `^(a+)+$` cannot freeze the page, and the next
run starts a fresh worker. Empty matches advance by a whole code point in Unicode mode. At most
10,000 matches are collected and 500 are listed.

**Text diff and code diff** share one engine and one screen (different defaults). The engine
is our own implementation of Myers' O(ND) algorithm in linear space (middle-snake divide and
conquer). Lines that occur on only one side are dropped before the search, as GNU diff does: it
keeps the result minimal and makes very different inputs cheap. Changed line pairs get a word
diff. Output includes a unified patch (`diff -u` format, 3 lines of context, "No newline at end
of file" markers); a line's newline counts as part of it, so a shared last line that ends only
one side without a newline is written as removed and added. Tests: minimality against
brute-force LCS on 3,000 random cases, and 400 random patches applied with `patch`.

## D-030 — Dice roller and coin flip; no separate list shuffler (2026-12-22)
Dice use `randomBelow` (crypto.getRandomValues with rejection sampling), so every face is
exactly equally likely; coins use one random bit per flip. Unit tests include a chi-square check
on 60,000 d6 rolls. A short roll history stays in page memory only.

The catalog's "random list shuffler" (T341) is not built as its own page: the released "shuffle
lines" tool already shuffles a list with the same cryptographic generator, and a second page
doing the same thing would add nothing. It stays in the backlog until it has a distinct purpose.

## D-031 — Colour converters and contrast checker (2026-12-22)
The four converters (HEX→RGB, RGB→HEX, RGB→HSL, HSL→RGB) are one screen that accepts every
format; each page puts its own target format first. Parsing follows CSS Color 4 for hex,
rgb() and hsl() (legacy commas or modern spaces with "/ alpha", hue units deg/turn/rad/grad).
HSL is shown with one decimal: whole numbers can't reproduce every RGB colour, and a test
round-trips a grid of RGB colours through HSL exactly. HSL is computed from the rounded RGB
channels, so all outputs describe the same colour.

The contrast checker uses the WCAG 2 relative-luminance formula (0.04045 threshold). The ratio
is cut, not rounded, to two decimals, so a failing 4.499 never reads "4.50". Transparent text is
flattened onto the background and a transparent background onto white. When AA normal text
fails, it suggests the nearest passing text colour with the same hue and saturation (binary
search on HSL lightness, in both directions).

## D-032 — Everyday calculators on the shared calculator (2026-12-22)
Savings goal, salary converter, fuel cost and download time are specs for `makeCalculator`,
which gained: a plain `number` field kind, `showIf` (a field hidden by the current inputs is also
skipped in validation, e.g. distance in km vs miles), and `duration` (seconds, shown as the two
largest units) and `months` (shown as years and months) outputs, with "never" for an infinite
result. Savings use monthly compounding with end-of-month deposits and solve for the months
in closed form (rounded up) or for the deposit. Fuel supports L/100 km, km/L and US or UK mpg
(gallon sizes differ). Download time keeps decimal (GB) and binary (GiB) units apart, converts
bytes to bits, and applies a user-set overhead (default 10%). The catalog's sales-tax calculator
is left out: the VAT calculator already adds or removes a percentage tax.

## D-033 — Statistics, standard deviation and combinations (2026-12-22)
Statistics and standard deviation share one screen and `tools/math/stats.ts`. Accuracy matters
more than speed here: sums use Neumaier's compensated addition and the variance a two-pass
method with the correction term, so data with a large common offset (1,000,000,004 …) gives
exact results where the textbook one-pass formula fails. Quartiles use linear interpolation
(Excel QUARTILE.INC, R type 7, NumPy default), stated on the page. Lists are split on spaces,
new lines and semicolons, and on commas only where the decimal separator is a dot. Expected
values are checked against Python's `statistics` module.

Combinations and permutations are exact BigInt results (n, k ≤ 1,000, up to about 3,000 digits),
with a powers-of-ten approximation for long numbers and the "1 in N" odds of one combination.

## D-034 — Fractions, ratios and quadratic equations (2026-12-22)
Fractions and ratios use one exact BigInt rational type (`tools/math/rational.ts`). Decimals are
parsed exactly from their digits, so 0.1 + 0.2 is 3/10; repeating decimals are found by tracking
remainders and the period is drawn with an overline (capped at 60 digits, then "…"). The ratio
tool simplifies to whole numbers and solves A : B = C : x exactly.

The quadratic solver uses the numerically stable form (larger root from q = −½(b + sign(b)√D),
the other from c/q), so tiny roots are not lost to cancellation when b² ≫ 4ac. For whole-number
coefficients up to 10⁶ it also gives the exact form (p ± q√r)/s with r square-free, or two
fractions when the roots are rational. a = 0 is solved as a linear equation. The graph is a plain
inline SVG (decorative; the values are in the text).

## D-035 — URL tools: parser, query builder, UTM builder and remover (2026-12-22)
The first Internet & Network tools. All four use the browser's WHATWG URL parser and never fetch
the link (tested). A bare "example.com/x" gets https:// with a visible note. Query strings are
handled as raw "&"-separated pieces, so parameters that are kept stay exactly as they were
(their original encoding included); only removed or added ones change. New names and values are
encoded with encodeURIComponent (spaces as %20), and a parameter with the same name replaces the
old one. "Tracking" means utm_* plus a short, conservative list of well-known click and mailing
identifiers (fbclid, gclid, msclkid, …); the remover strips only utm_* unless that wider option is
ticked. Lines that are not links are left unchanged.

## D-036 — IP tools: subnets, CIDR ranges and validation (2026-12-22)
IPv4 and IPv6 share one BigInt engine (`tools/net/ip.ts`), so the same code computes a /26 and a
/48. Parsing is strict: dotted-decimal IPv4 rejects leading zeros (octal in some software) and
values over 255, with the reason shown; IPv6 accepts "::", an embedded IPv4 tail and a zone ID.
Output follows RFC 5952 (checked against Python's `ipaddress` on 3,000 random addresses), with
IPv4-mapped addresses keeping their dotted tail. IPv4 subnets reserve the network and broadcast
addresses except /31 (RFC 3021) and /32. Range-to-CIDR returns the minimal block list (same as
`ipaddress.summarize_address_range`), capped at 256 blocks; subnet splitting lists up to 256.
Address types come from the IANA special-purpose registries (RFC 6890 and successors), most
specific first. Nothing is looked up on the network.

## D-037 — The theme survives a client re-render of `<html>` (2026-12-22)
Under heavy parallel test load, a page reload occasionally hit React error #418 (a hydration
mismatch). React then re-renders the root on the client and resets `<html>`'s attributes, which
removed the `dark` class set by the inline theme script: the page fell back to the light theme.
`ThemeToggle` (on every page) now watches `<html>`'s class and re-applies the saved theme (or
the system preference when nothing is saved) whenever it goes missing. If storage is
unavailable it does nothing. The cause of the rare mismatch is not yet identified (it did not
reproduce in five manual dark-mode reloads); this keeps users' theme correct whatever its cause.

## D-038 — HMAC and JWT tools use Web Crypto only (2026-12-22)
HMAC and JWT signature checks use the browser's Web Crypto API; no JWT or crypto library is
added. Web Crypto refuses an empty HMAC key, so an empty key is replaced by one block of zero
bytes, which RFC 2104 padding makes identical. An expected HMAC may be hex or Base64(url); a hex
string of the right length is read as hex first, and bytes are compared without stopping early.
The JWT verifier supports HS256/384/512, RS*, PS* (salt length = hash length), ES* (raw r||s
signatures, as JWS requires) and EdDSA (Ed25519, where the browser supports it). Public keys are
read from PEM (SPKI, or PKCS#1 wrapped into SPKI), a JWK or a JWK Set (chosen by `kid`).
Private keys and certificates are refused with an explanation, `alg: none` is never reported
as valid, and `jku`/`x5u` key URLs are shown as a warning but never fetched. The inspector says
plainly that decoding is not verification. Expected values in tests come from Node's crypto and
RFC 4231.

## D-039 — Masking and tracking inspection are heuristics that say so (2026-12-22)
Email addresses are found with a Unicode-aware pattern for name@domain.tld; anything without a
top-level domain is left alone. Phone numbers are found by shape: 7–15 digits (the E.164
maximum), optionally after "+" or "00", with single spaces, dots, hyphens or bracketed groups.
To avoid masking things that are not phone numbers, dates, IPv4 addresses, single-dot decimals,
ISBN-13 numbers and bare digit runs under 10 digits are skipped. Masking replaces digits only,
so the original layout stays. The calling code is found with the E.164 prefix-free rule
(1 and 7 have one digit, a fixed list has two, the rest three). Both tools show how many items
were masked and tell the user to review the result. The tracking inspector reuses the remover's
conservative list (D-035) and adds a kind (campaign tag, ad click ID, recipient ID, analytics
ID) and the defining service; unknown parameters are never flagged as tracking.

## D-040 — Time tools use the browser's clock and IANA data (2026-12-22)
The time zone converter relies on `Intl` and the IANA database built into the browser; no time
zone library or data file is added. A wall-clock time is resolved by testing the offsets a day
before and after: two valid instants mean the time happens twice (the first is used and both
offsets are shown), none means it is skipped (it is read with the offset before the jump, the
usual behaviour, and the user is told). Results were checked against Python's `zoneinfo`,
including half-hour DST (Lord Howe). The countdown fixes its end time when started, so it stays
exact when background tabs are throttled; the beep is generated with Web Audio (no sound file).
The stopwatch uses `performance.now()`, which does not jump when the system clock changes.
Nothing is stored between visits.

## D-041 — CSV tools use our own RFC 4180 parser (2026-12-22)
CSV and TSV are read by a small own parser rather than a library: quoted fields may hold the
delimiter, line breaks and doubled quotes; CRLF, LF and CR endings and a UTF-8 BOM are accepted;
blank lines are not records. Malformed input is never rejected outright: a quote inside an
unquoted field is kept as text and an unclosed quote runs to the end, and both are reported with
their line. The delimiter is detected from the first lines (most columns, most consistent).
Writing quotes a field only when it needs it. CSV to JSON makes header names unique and keeps
extra cells; type detection turns only unambiguous values into numbers and keeps integers beyond
2^53 as text so no digit is lost. JSON to CSV accepts arrays of objects (union of keys), arrays
of arrays, one object or an object wrapping one array, and can flatten nested objects. An opt-in
option prefixes cells starting with = + - @ with an apostrophe against CSV injection; it is off
by default so data is not changed silently. Downloads of CSV/TSV start with a UTF-8 BOM so
Excel reads non-ASCII letters correctly.

## D-042 — CSV table operations keep the header and read numbers in common formats (2026-12-22)
The column selector, row filter, deduplicator and sorter treat the first row as the header by
default and never filter, deduplicate or move it. Numbers in cells are read in the forms people
actually type: 1234.5, 1,234.5, 1.234,5, 1 234,5 and 12%. A single comma followed by exactly three
digits is a thousands separator (1,500 = 1500), any other single comma is a decimal comma
(15,5 = 15.5), and a single dot is always a decimal point. Sorting is stable, uses natural text
order (item 2 before item 10) with the page's locale, and puts empty cells last in either
direction; "Detect" sorts numerically only when every non-empty cell is a number. The
deduplicator compares whole rows or chosen columns, trims spaces, and keeps the first or last
copy in the original order. Transpose pads short rows first so values never shift. Results keep
the input's delimiter.

## D-043 — Web developer tools follow the standards plus current browser rules (2026-12-22)
The MAC validator accepts the four common EUI-48 notations, rejects mixed separators and reports
the multicast and locally-administered bits; it shows the OUI but no vendor name, because that
needs the IEEE registry (a large download we don't ship). Slugs transliterate Turkish letters,
Cyrillic (a simplified BGN/PCGN scheme: щ → shch, ю → yu, the form most sites use) and Latin
letters Unicode can't decompose (ß, æ, ø, ł …); characters with no Latin form are dropped and
counted, or kept on request. The header formatter parses HTTP/1.1 blocks, HTTP/2 pseudo-headers
and folded lines, flags names that aren't RFC 9110 tokens and headers that shouldn't repeat, and
only reports whether common security headers are present, not whether their values are strict.
The cookie inspector parses Set-Cookie per RFC 6265 and applies what browsers do today: SameSite
defaults to Lax, SameSite=None and Partitioned need Secure, the __Secure-/__Host- prefix rules,
Max-Age over Expires, and the 400-day lifetime cap.

## D-044 — Pomodoro counts from the clock; SEO generators check against the specs (2026-12-22)
The Pomodoro timer stores when the current phase ends and derives the time left from the clock,
so a throttled background tab stays correct; only phases that run to the end count, and every
n-th finished focus session (default 4) is followed by the long break. The robots.txt generator
writes RFC 9309 groups, flags paths that don't start with / or *, relative sitemap URLs, groups
without a user agent, and a site-wide block for every crawler; it notes that Google ignores
Crawl-delay. Its AI preset lists crawlers by their published user-agent tokens and leaves
ordinary search crawling alone. The hreflang generator canonicalises codes with
Intl.getCanonicalLocales, checks the language against the browser's locale data, and catches
the frequent mistakes that aren't languages themselves (jp, gr, cn, dk, cz, ua, en-UK, en_US);
codes that are real languages, such as kr (Kanuri) or br (Breton), are not second-guessed.

## D-045 — SEO builders work only from what the user types (2026-12-23)
The sitemap generator builds sitemap.xml from a pasted URL list instead of crawling, so nothing
is fetched and private or staging sites work; it escapes XML, drops fragments and duplicates,
flags other hosts and the 50,000-URL limit, and offers lastmod, changefreq and priority while
noting that Google ignores the latter two. The meta tag generator writes title, description,
canonical, robots (only when restricting), Open Graph and twitter:card/twitter:site (X falls
back to the og: tags). Its previews are approximations and the share image is never loaded, so
no request leaves the page. Length guides are ~60 characters for titles and 70–160 for
descriptions, shown as warnings. The canonical URL builder relies on the WHATWG URL parser
(host case, default ports, dot segments), then applies the chosen rules; by default it upgrades
to https, drops index files, tracking parameters (the tracking inspector's list) and fragments,
and keeps the path's case because most servers are case-sensitive.

## D-046 — Text counters have their own job; extractors stay practical (2026-12-23)
Per D-019 the counters don't repeat the word counter's overview. The **character counter** checks
a limit and adds what limits are measured in: SMS segments (GSM 03.38 default alphabet, extension
characters count twice, otherwise UCS-2 at 70/67), Unicode code points, UTF-16 code units and
UTF-8 bytes. The **sentence** and **paragraph counters** list every piece with its length and flag
those over an adjustable limit (25 words / 150 words). Sentences use `Intl.Segmenter`, then merge
after common EN/TR/RU abbreviations and initials, and split at line breaks. The **reading time
estimator** uses a chosen speed (careful 180, average 230, fast 300, skim 450, aloud 140,
presentation 120 or custom) and rounds up to the second.
The **extractors** use practical patterns, not full RFC grammars. Emails need a dotted domain and
a TLD of 2+ letters, and are de-duplicated ignoring case. URLs start with http(s):// or www.,
lose sentence punctuation and keep a closing bracket only when it is balanced; bare domains are
not matched. Phone numbers are labelled candidates: 7–15 digits; dates, IPv4 and decimals are
skipped; + or 00 becomes +country format; no numbering plan is checked (that would need a library).

## D-047 — XML tools use their own parser and never load external entities (2026-12-23)
XML formatter, validator and the XML ↔ JSON converters share one well-formedness parser written
for the project (`tools/dev/xml.ts`). DOMParser isn't used: its error messages differ by browser
(and it doesn't exist in Node for unit tests), and formatting through a DOM would rewrite
entities and attribute quotes. The parser checks XML 1.0 well-formedness: names, matching tags,
quoted and unique attributes, entity and character references, one root, comments, CDATA,
declaration placement. It reports line and column. Only the five predefined entities are
allowed unless a DOCTYPE is present; DOCTYPE contents are skipped, never expanded, and no
external DTD is fetched (no XXE or entity-expansion risk). DTD or XSD validation is out of scope.
Formatting only changes whitespace between elements; elements with mixed content or
`xml:space="preserve"` are emitted as written. XML → JSON uses a configurable attribute prefix
(default "@"), "#text" for text beside elements, arrays for repeated names (optionally always),
and keeps values as strings unless the user enables number/boolean typing, since XML has no types.
JSON → XML reuses the exact-number JSON parser (D-018), maps prefixed keys to attributes, repeats
elements for arrays, unwraps a single top-level key as the root so conversions round-trip, and
renames keys that aren't valid XML names (listing every rename).
The generic "report" output label now reads "Result shown on the page" instead of "Counts on the
page", which fits validators and references as well as counters.

## D-048 — CSV merge, split and header editor (2026-12-23)
**Merge** stacks rows (append), never joins on a key. It matches columns by header name by
default, ignoring case and surrounding spaces; columns appear in first-seen order, and the tool
lists which file lacks which column (those cells stay empty). Positional matching and headerless
input are also supported. Each source's delimiter is detected on its own, and an optional first
column records the source name. **Split** works every N rows, into N near-equal files, or one file
per column value (trimmed, in first-appearance order). The header repeats in every part. The
limit is 1,000 parts; file names are sanitised, and parts download singly or as one ZIP (fflate,
stored). **Header editor** rewrites only the first row. Manual renames come first, then a style
(snake, camel, Pascal, kebab, Title, lower, upper or kept), optional ASCII transliteration (the
slug generator's rules, D-043), and de-duplication / naming of empty headers; it can also add a
header row to headerless data. All CSV downloads keep the UTF-8 BOM for Excel (D-041).
Search ties now keep registry order instead of alphabetical order: with "CSV merge" added, the
query "combine" scored Merge PDF and CSV merge equally and the alphabetical tie-break put the newer,
narrower tool first.

## D-049 — Cron expression builder and lorem ipsum generator (2026-12-23)
**Cron** uses the standard five fields (crontab, cronie, Kubernetes CronJob, GitHub Actions):
lists, ranges, steps, `a/n` meaning "from a to the end", JAN–DEC and SUN–SAT names, 7 as Sunday,
`?` in the day fields, and the `@hourly`…`@yearly` macros. `@reboot` is reported as having no
schedule. Six- and seven-field formats (Quartz, Spring) are out of scope and stated in the FAQ.
When both day of month and day of week are restricted, a day matching either runs (Vixie cron);
the page shows a note whenever that applies, since it surprises many users. Each field is
described from structured parts so wording is translated, with month and day names from `Intl`.
Next runs are found day by day for up to eight years (so 29 February schedules work and 30
February reports "never runs"), in local time or UTC; local times that a daylight-saving change
skips are left out and a repeated hour runs once. The run list refreshes every 30 seconds.
**Lorem ipsum** uses the classic word list from Cicero's De finibus (public domain), with an
optional standard opening sentence, random 6–14-word sentences and 3–7-sentence paragraphs from
`crypto.getRandomValues`. One limit for all units, 1,000, matches the registry's `maxCount`.

## D-050 — File checksums, verification, duplicates and sizes (2026-12-23)
Four Archive & Files tools take any files or whole folders (paths kept) and are offered for every
file dropped on the home page. **Hashing** reuses the hash worker, one file at a time with byte
progress and cancel. Web Crypto only hashes a whole buffer, so SHA-256 now streams files over
64 MB through our own incremental SHA-256 (FIPS 180-4, checked against Node and Web Crypto in unit
tests), like MD5 already did; SHA-256 and MD5 therefore handle files of any size, while SHA-1 and
SHA-512 keep the 1 GB in-memory limit and the page says so before running. The per-file limit is
64 GB and the total 512 GB, enforced on the page. **Checksum lists** use the sha256sum format by
default (so `sha256sum -c` works) or the BSD format; MD5 and SHA-1 are labelled legacy.
**Verify** accepts a bare hash, sha256sum/md5sum lines (with or without the binary marker) and BSD
lines; the algorithm comes from the hash length. Entries pair with files by exact path, then by a
path ending (a list made inside a folder against a picked folder), then by a unique file name. Each
result shows matches, mismatches (with both digests), listed files not chosen and chosen files not
listed. The FAQ notes that a match only helps if the hash came from a trusted source.
**Duplicates** hashes only files that share a size with another (non-empty) file, then groups by
size and SHA-256; groups are sorted by space that could be freed. Nothing is deleted: a page can't.
**Sizes** reads names and sizes only (no content), so it is instant; it totals by extension and by
first-level folder (one level below a single picked folder), lists the 20 largest files and offers
a CSV of every file, with spreadsheet formula characters quoted.

## D-051 — CSS formatter and minifier (2026-12-23)
Our own tokenizer keeps strings, comments and unquoted `url()` intact (data URIs contain `;` and
`//`), and a statement parser builds rules, at-rule blocks, nested rules (native CSS nesting) and
declarations; a statement is a rule when `{` comes before `;` or `}`. Unclosed comments, strings
and blocks and stray `}` are reported with a line number instead of producing output. **Format**
indents by 2, 4 or a tab, puts each declaration on its own line with `prop: value;` (a missing last
semicolon is added), optionally splits selector lists one per line, normalises spaces after commas
and in at-rule conditions, keeps comments (attached to the rule that follows) and leaves custom
property values untouched. **Minify** removes comments (keeping `/*!` licence comments by default),
whitespace around selector combinators and commas, after `(` and before `)`, and the last semicolon
in each block; optionally empty rules. It never rewrites values (no colour shortening or rule
merging), so spaces that matter — `calc(1px + 2px)`, descendant selectors, `0 auto` — stay.

## D-052 — HTTP status code reference (2026-12-23)
The list is the IANA HTTP Status Code Registry: 62 codes with their registered reason phrases and
defining documents (RFC 9110 for the core set); the unassigned 306 is left out. Each code has a
short description written for this site in every language (in the message files, checked by a unit
test to cover exactly the same codes). 102, 305, 418 and 510 are marked "not for new use" (removed
from current WebDAV, deprecated, reserved and obsoleted respectively); codes that RFC 9110 lists as
heuristically cacheable are marked. Search matches a number prefix ("40"), a class ("4xx") or all
words in the phrase or the localised description, ignoring case and accents. The reference is
static data in the page; nothing is fetched.

## D-053 — MIME type reference, binary compare and archive inspector (2026-12-23)
**MIME types:** 100 types that browsers and servers commonly send, each with its extensions and a
localised name. Registration status is not claimed per type (the IANA registry changes and several
common types are aliases); only "x-" subtypes are marked, because RFC 6838/6648 put them outside
the standards tree by definition. A query with a dot is read as a file name, so "Quarterly
Report.docx" finds the type for ".docx"; exact extension matches come first.

**Compare binary files:** both files are read in 4 MB slices and compared as they arrive, on the main
thread (a 4 MB compare takes a few milliseconds, and reading yields between slices), so any size
works with bounded memory; limits are 64 GB per file like the hashing tools. Comparison is by
position: consecutive differing bytes form a range, ranges are joined across slice boundaries, the
first 200 are kept and all are counted. A size difference is reported separately from differing
bytes. The hex view reads only 48 bytes around the chosen offset.

**Inspect archive contents:** ZIP and TAR, detected by content, not by extension. For ZIP only the
tail is read to find the end records, then exactly the central directory (the shared `listZip` gained
a `base` offset for this); TAR is walked header by header, skipping file data, with ustar prefixes,
GNU long names and pax path/size/mtime/linkpath. Nothing is extracted. Warnings: names that leave the
extraction folder (`..`, absolute or drive paths, unsafe symlink targets), files over 1 MB that expand
more than 100 times, encrypted entries, repeated paths. gzip/bzip2/xz, 7z and RAR are recognised and
explained rather than attempted. ZIP times have no time zone, so the CSV writes them without one;
TAR times are UTC and written as ISO 8601 with "Z".

**Limits panel:** tools that take an exact number of files now say "Exactly 2 files per run" instead
of "2–2 files per run".

## D-054 — TAR, TAR.GZ and GZIP tools (2026-12-23)
No new dependency: gzip streams use fflate 0.8.4 (already used for ZIP), and TAR is our own code.
Create ZIP and Extract ZIP were generalised (a `format` prop) instead of copied, so TAR and TAR.GZ get
the same file list, folder handling, safe paths, cancel and "Save all to a folder".

**Writing:** POSIX ustar headers; a pax `path` record is added when a name has non-ASCII characters
or doesn't fit the 100+155-byte name/prefix fields, and a pax `size` (plus GNU base-256) past 8 GiB.
Paths get the same cleaning and de-duplication as ZIPs. Browsers don't expose permissions or owners,
so files are mode 644 with uid/gid 0. Output was checked with bsdtar and gzip (`tar -tvf`, `tar -xzf`,
`gzip -t`). Create GZIP keeps the original name in the header only when it is plain ASCII, because
RFC 1952 names are ISO 8859-1.

**Reading:** a TAR is never loaded whole: only headers are read to list it, and each entry is a
`Blob.slice` of the file, so Extract TAR accepts up to 64 GB. A TAR.GZ must be decompressed from the
start, so it is gunzipped once in the worker (1 GB in, at most 2 GB out, else the new
`archive_too_large` error) and then read the same way. Links and special entries can't be created by
a browser: they are counted ("1 link skipped") rather than silently dropped; macOS `._` AppleDouble
files are hidden like `__MACOSX/`. Extract GZIP handles multi-member files, names the result from the
header (else the file name without `.gz`, `.tgz` → `.tar`) and points to Extract TAR.GZ when the result
is a TAR. The `corrupt_archive` message no longer says "ZIP", since it now covers every format.

The worker's `open` keeps returning the entry list; the skipped count comes from a separate
`skipped` call so the method's result type didn't change. The output format label now keeps inner
dots (".tar.gz" shows as TAR.GZ, not TARGZ).

## D-055 — ZIP ⇄ TAR converters and Detect file type (2026-12-23)
No new dependency. **Converters** (T114, T115) reuse the readers and writers of D-054: entries are
read from the source (inflated from a ZIP, sliced from a TAR, after gunzipping a TAR.GZ once) and
written by the same Create ZIP / Create TAR writers, so paths get the same cleaning. Everything is
held in memory, so input and unpacked total are both capped at 2 GB; a ZIP target also stays under
4 GB and 65,535 files because fflate writes no ZIP64. What the target can't carry is listed after
converting rather than dropped silently: encrypted or unsupported ZIP entries, TAR links and devices,
and empty folders (the writers store files; folders come with their paths). ZIP to TAR offers TAR or
TAR.GZ; TAR to ZIP accepts both, recognised by content.

**Detect file type** (T119) reads only the first 40 KB of each file (enough for TAR at 257 and ISO
9660 at 32 769) and, for ZIPs, the central directory, so files of any size are identified at once.
Weak signatures get a second check to avoid false positives on text: BMP header size, Ogg version,
MIDI header length, TS sync bytes every 188, font table counts, glTF version. ZIP-based formats are
told apart by their stored `mimetype` (OpenDocument, EPUB) or the names inside (Office, APK, JAR).
Text is decoded as strict UTF-8 (or UTF-16 by BOM) and classified only by how it starts (XML, SVG,
HTML, JSON, iCalendar, vCard, PEM, scripts, WebVTT); anything else is "plain text", and any common
text extension counts as matching, because content alone can't prove CSV, Markdown or code. "Save a
copy as …" downloads the same bytes under the usual extension; the file itself is never changed.

The home page's content sniffing now also recognises TAR and GZIP, so dropped archives are offered
to the TAR, TAR.GZ and conversion tools. `ArchiveItem.offset` became optional to stay compatible with
older local copies of the code.

## D-056 — Split file, Join file parts and Bulk rename (2026-12-23)
No new dependency. **Split** (T116) and **Join** (T117) never copy data: parts are `Blob.slice`s of
the original and a joined file is `new Blob(parts)`, which browsers compose lazily, so files of any
size work (the limit is set at 256 GB, with up to 1,000 parts of at least 1 KB). Parts are named
`name.ext.001` (at least three digits, so they sort), the convention of 7-Zip, HJSplit and
`split -d`, and the result shows `copy /b` and `cat` commands for joining without the site. File
names can be hostile (`$(…)`, backticks), so the POSIX command single-quotes them with a `./` prefix;
cmd.exe expands `%` and `!` even inside quotes, so no Windows command is shown for such names, and
none at all for names with control characters. Parts are
downloaded one by one or saved into a picked folder (File System Access, Chrome and Edge); there is
deliberately no "download all as ZIP", which would only copy the same bytes again. Join sorts by the
number at the end of the name (`.001`, `.part2`, `_03`, `-4`), not alphabetically, keeps unnumbered
files at the end, and warns about gaps, duplicate numbers, mixed base names and a set that doesn't
start at 0 or 1; the order can still be changed by hand. Its input kind is "any", because parts are
arbitrary bytes.

**Bulk rename** (T118) can't rename files on disk from a web page, so it writes renamed copies: a ZIP
with stored (uncompressed) entries made in the archive worker, or files written into a picked folder.
Rules apply in a fixed order (find/replace, case, spaces, numbering, prefix/suffix, extension), the
extension is only touched by its own rule, and numbering follows the chosen order (name, using
natural sort; date modified; size; or as added). Results are made safe for Windows, macOS and Linux
(reserved names, forbidden characters, trailing dots) and unique per folder, case-insensitively,
with " (2)" suffixes. A CSV of old and new paths is offered as a record. The folder-saving code moved
to `tools/archive/save-folder.ts` for these tools; Extract ZIP keeps its own copy for now.

The "Formats" panel shows "The original file, rebuilt" for tools whose output keeps the input's own
format (output extension `""`).

## D-057 — WebP, BMP and GIF converters (2026-12-23)
Six converters (T053–T056, T063, T065) reuse the image tool of D-016: decode with
`createImageBitmap`, draw on a canvas in the image worker, encode with the browser. No new dependency.
A `to-webp` mode was added (default quality 80, where WebP looks like a JPG at about 90); the other
tools are the existing `to-jpg` and `to-png` modes with WebP, BMP or GIF inputs. BMP is now a sniffed
file kind ("BM" plus a known DIB header size, so text starting with "BM" isn't taken for one), so a
BMP dropped on the home page is offered to BMP to PNG. Browsers can't write GIF or BMP, so any mode
that would keep those formats writes PNG instead. GIF and animated WebP decode to their first frame,
which the GIF tool states up front. Safari can't encode WebP; rather than silently producing a PNG
named .webp, the encoder already refuses a mismatched result (`unsupported_output`), and the WebP
tools say which browsers can save WebP. The PNG note no longer says the PNG is "larger than the JPG"
when the input isn't a JPG.

## D-058 — Rotate, flip, grayscale and invert (2026-12-23)
Four image edits (T078, T079, T090, T091) are new modes of the D-016 image tool. Rotation and
flipping are one canvas transform (`orientMatrix` in `tools/image/shared/filters.ts`), applied
after the photo is turned upright from its camera orientation, so what the thumbnail shows is what
is rotated; quarter turns are exact, so PNG results are pixel-for-pixel. Grayscale uses the Rec. 709
luma weights and invert replaces each channel by 255 minus it; both run on `getImageData` in the
image worker rather than through the canvas `filter` property, so the numbers are exact, unit-tested
and the same in every browser, and both keep alpha. The output keeps the input's format (GIF and BMP become PNG, as in
D-057). Thumbnails preview the edit with CSS. The GIF note now shows only on the GIF tool or when a
GIF is added.

## D-059 — Blur, pixelate, brightness, contrast and saturation (2026-12-23)
Five slider edits (T085–T089) are further modes of the image tool, computed on `getImageData` in the
worker by `applyAdjustment` (`tools/image/shared/filters.ts`, unit-tested). Brightness, contrast and
saturation use the CSS filter formulas with factor 1 + amount/100, so the thumbnail preview (a CSS
filter) matches the result; saturation −100% gives the same Rec. 709 gray as T090. Blur is three
separable box-blur passes (close to a Gaussian, linear time whatever the radius) and pixelate takes
exact block averages; both work on premultiplied colour so transparent pixels don't darken edges.
The blur radius is in image pixels and the thumbnail preview scales it down. Blurring part of an
image (faces, plates) needs a region editor and is left for later; the FAQ says so and points to
crop and pixelate, and warns that small-block pixelation of short text can sometimes be reversed.
(Region editing was added in D-164.)

## D-060 — Compress WebP, grayscale PNG, rounded corners and borders (2026-12-23)
Four more modes of the image tool (T082, T073, T096, T095). Compress WebP shares the compress
mode's rules (quality 75, optional longest side, the original is kept when the result isn't
smaller) with WebP output, and accepts only WebP by content. Image to grayscale PNG is the T090
filter with PNG output whatever the input. Rounded corners clip with a `destination-in` fill of an
`arcTo` path (antialiased, and not relying on `roundRect`); the radius is a percentage of the
shorter side, so 50% turns a square into a circle; JPG input becomes PNG because the corners are
transparent, which the tool says before running. Borders are added outside the image as four
rectangles (`frameRects`, unit-tested), so transparent areas inside stay transparent and the output
grows by twice the width; the size check covers the framed size.

## D-061 — Image ⇄ Base64 and the image color picker (2026-12-23)
T071, T072 and T097 live in `tools/image/Base64ColorTools.tsx`, with the encoding and decoding in
`tools/image/base64.ts` (unit-tested). The image type always comes from the bytes: PNG, JPG, GIF,
WebP and BMP use the shared signatures; ICO, AVIF and SVG (an XML root `<svg>`) are recognised
here, and a data URI whose declared type disagrees is flagged and downloaded with the real type.
Pasted text may be plain or URL-safe Base64 or a data URI, also inside an HTML `src`, CSS `url()`
or Markdown image, and URL-encoded SVG data URIs decode too. Encoding is chunked, since `btoa` of a
spread array overflows the stack on large files; input is capped at 10 MB (≈13 MB of text), and the
tool notes that inlining suits small images. A decoded SVG is only previewed through `<img>`,
where browsers never run scripts. The color picker reads the full-size, upright pixels once into
`ImageData` and samples them under the pointer (hover previews, click picks) or a keyboard cursor
(arrows, Shift for 10 px, Enter); values are shown as HEX, RGB and HSL with the color tools' formatters.

## D-062 — View and remove EXIF metadata, without re-encoding (2026-12-23)
T093 and T092 use our own reader (`tools/image/metadata.ts`, unit-tested with hand-built JPEG, PNG
and WebP files) rather than a library. It walks JPEG segments up to the scan, PNG chunks and WebP
RIFF chunks, and parses EXIF TIFF (IFD0, EXIF, GPS, and IFD1 only to detect a thumbnail) with a
bounds check on every read, at most 1000 entries per IFD, a loop guard and value caps, since the
bytes are untrusted; a damaged block hides only itself. Removal copies image data byte for byte:
JPEG drops APP1 (EXIF, XMP), APP13 (IPTC), COM and other APPn except APP0 (JFIF) and APP14 (Adobe,
needed to decode); PNG drops eXIf, tEXt, zTXt, iTXt and tIME (new chunks get valid CRCs); WebP drops
EXIF and XMP and fixes the VP8X flags and the RIFF size. By default the ICC profile is kept (it
holds no personal data and colours would shift) and so is the orientation, rewritten as a minimal
EXIF block with only that tag, because dropping it shows phone photos sideways; both can be turned
off. The viewer names the common tags (others by number), shows GPS in decimal degrees without
linking to any map service, and sums up what the file reveals (location, serials or owner,
embedded thumbnail, dates) before the details.

## D-063 — SVG to PNG, JPG and WebP through the browser's own SVG renderer (2026-12-23)
T066–T068 add "svg" as a file kind, recognised by content: after an optional BOM, XML declaration,
comments, processing instructions and a DOCTYPE, the first element must be `<svg>`; a DOCTYPE with
an internal subset (entity definitions) is refused. Each file is parsed with DOMParser (no scripts,
no loading), its root gets the output width and height (plus a viewBox from its own size when it has
none, so it is scaled rather than cropped), and it is drawn from a blob URL through an `<img>`. In
that image context browsers run no scripts and load no external resources (fonts, images, CSS),
which keeps conversions private; the e2e test checks that a linked image and a script never cause a
request. The cost: web fonts linked by the SVG are not used, which the FAQ explains. The intrinsic
size follows the browser rules (absolute units at 96 px per inch, the viewBox otherwise, 300 × 150
when there's neither, flagged in the list). Drawing happens on the main thread because workers
can't decode SVG. A canvas that a browser refuses to export (e.g. `<foreignObject>` in some
browsers) gives a specific message.

## D-064 — ICO reading and writing in our own code (2026-12-23)
T069 and T070 add "ico" as a content-detected file kind (ICO or CUR header with a plausible
directory). Reading (`tools/image/ico.ts`) checks every offset against the file, reads at most 256
entries, and skips a broken entry instead of failing the whole icon. PNG entries are extracted byte
for byte; bitmap entries (1, 4, 8, 24 and 32-bit, uncompressed) are decoded to RGBA, with the AND
mask deciding transparency unless a 32-bit image carries its own alpha, and sides capped at 1024 px.
Browsers can't be relied on here: they show only one image from an icon. Writing stores 16–128 px
as 32-bit bitmaps with an empty mask, which every program reads, and 256 px as PNG, as Windows does,
which keeps files small. Each size is drawn separately from the source with step-wise halving, so
small sizes stay smooth. A non-square image is fitted with transparent margins (default) or
cropped to a centred square.

## D-065 — AVIF input and a batch converter; AVIF output waits (2026-12-23)
"avif" is a content-detected kind: an ISO-BMFF `ftyp` box whose major or a compatible brand is
`avif` or `avis` (HEIC files, also ftyp-based, don't match). T059 and T060 reuse the image pipeline,
so AVIF is decoded by the browser's own codec (current Chrome, Edge, Firefox, Safari 16.4+); a
browser without it reports the usual "can't read" error, which the FAQ explains. T074 adds a
`convert` mode to the shared image tool, with the target format (JPG, PNG or WebP) chosen in the
page and mixed inputs allowed. JPG and PNG to AVIF (T061, T062) stay planned: no browser can encode
AVIF through the canvas, so they would need a WebAssembly encoder, which is a new dependency for
the owner to approve. The AVIF fixtures were written by macOS `sips`.


## D-066 — Text and logo overlays drawn on a canvas (2026-12-23)
T084 (add text) and T083 (add a logo watermark) share one tool. Every setting is relative to the
image: text size and margins are a percentage of the shorter side and logo width a percentage of
the image width, so one setting fits a batch of differently sized photos and the small live
preview matches the full-size result. The overlay is drawn once into an opaque sprite and then
placed with the chosen opacity, so the contrast outline doesn't darken where it overlaps the fill,
and repeated copies are cheap (capped at 2000). Text uses the system's generic sans-serif, serif
or monospace fonts; no web font is downloaded, so nothing leaves the device and no font licence is
involved. JPG and WebP keep their format, everything else becomes PNG, and metadata isn't copied.
The layout math lives in `tools/image/overlay.ts` and is unit-tested.

## D-067 — Collage maker with three fixed layouts (2026-12-23)
T094 offers a grid, a side-by-side strip and a vertical stack rather than free-form placement:
these cover the common uses (photo grids, before/after, stitching screenshots) with controls that
work by keyboard and on phones. The grid crops each image to the cell from the centre, or fits it
whole on the background; the strips never crop, scaling images to a shared height or width. An
unfinished last grid row is centred. The preview is drawn from downscaled copies made when images
are added; the result decodes each original again, one at a time, so memory stays bounded. The
output size is shown before running and is limited to what every browser can draw (16,384 px per
side, about 16.7 MP). The layout math lives in `tools/image/collage.ts` and is unit-tested.

## D-068 — PNG compression by colour quantization in our own code (2026-12-23)
T081 reduces a PNG to an indexed palette of at most 256 colours, the technique pngquant and
similar services use, written in our own code (`tools/image/png-quant.ts`) rather than a WebAssembly
build of libimagequant, which would be a new dependency under the GPL. The palette is found by
median cut on a 5-bit-per-channel RGBA histogram and refined by k-means; fully transparent pixels
share one entry and semi-transparent ones keep their alpha via `tRNS`. Optional Floyd–Steinberg
dithering (on colour only, damped to 3/4) hides banding. An image with no more colours than asked
is written with its exact palette, losslessly. The PNG is written with the smallest bit depth and
compressed with fflate (already a dependency). The work runs in a worker; a 12-megapixel image
takes about one second. A result that isn't smaller than the original is discarded and the
original returned, so the tool never makes a file bigger.

## D-069 — Animated GIF to WebP with our own decoder and container writer (2026-12-23)
T075 decodes GIFs in our own code (`tools/image/gif.ts`: LZW, interlacing, transparency, the
disposal methods, frames composited onto a canvas that starts transparent, as browsers draw it),
one frame at a time so memory stays bounded. Each composited frame is encoded by the browser's own
WebP encoder (`canvas.toBlob`), and `tools/image/webp-anim.ts` moves its VP8/VP8L and ALPH chunks
into ANMF chunks under VP8X + ANIM. Frames are full-canvas and not blended, so every frame is
exact; identical consecutive frames are merged into one longer frame. Delays follow browsers
(0 and 10 ms shown as 100 ms). The GIF loop value counts repeats after the first play while
WebP's counts plays, so n becomes n + 1; the e2e test checks with Chrome's ImageDecoder that both
files repeat the same number of times. Safari can't encode WebP; there the tool says so instead
of producing a PNG. A WebAssembly libwebp would remove that limit but is a new dependency.

## D-070 — Dedicated QR generators share one form (2026-12-23)
T328–T333 (Wi-Fi, vCard, e-mail, SMS, phone, calendar) are the QR code generator with one content
type fixed, so they get their own pages, titles and help without a second implementation. The
general generator offers all seven types; the shared labels moved to `common.qr`. Content follows
what phone cameras read: `WIFI:` with escaping, vCard 3.0 with CRLF and escaped `,;\`, `SMSTO:`,
`tel:` and `mailto:`, and a bare VEVENT. Event times are floating (no time zone), so 19:30 reads
19:30 on every phone; an all-day event's end date is exclusive, as iCalendar requires, so the
tool adds one day. Unit and e2e tests decode every code with jsQR, an independent decoder.

## D-071 — Barcode generators in our own code (2026-12-23)
T334–T336 encode EAN-13, UPC-A and Code 128 in `tools/qr/barcode.ts` from the published symbol
tables, with no new dependency. EAN/UPC accept the number with or without its check digit: a
missing one is added, a wrong one is reported with the expected digit rather than silently
corrected. Code 128 takes ASCII only (accented letters can't be encoded; FNC4 extended mode is
rarely supported by scanners) and up to 80 characters; it starts in set C for leading digit runs,
switches to C for 4+ digits at the end or 6+ in the middle, and uses set A only for control
characters. GS1-128 (FNC1) is not offered. PNG and SVG share one pixel layout, every bar on whole
pixels, with the quiet zones the standards require. Tests decode the bars independently: unit
tests with GS1 width tables, e2e tests from a pixel row of the downloaded PNG.

## D-072 — vCard files and placeholder images; two catalog items left out (2026-12-23)
T350 writes the same vCard 3.0 as the vCard QR generator, now with an optional birthday, plus
the line folding RFC 2425 asks for in files (75 octets, never splitting a UTF-8 character); QR
codes keep lines whole because scanners don't need folding. T347 draws a solid colour with the
size or the user's text, fitted to the width and to half the height; the SVG and the canvas
share one layout. Browsers that can't write WebP return PNG, and the file is named for what it
is. As with T341 (D-030), the "dummy text generator" (T348) is not built: the released lorem
ipsum generator already does it, so it stays in the backlog until it has a distinct purpose.

## D-073 — PDF metadata: edit and remove, nothing left behind (2026-12-23)
T018 and T019 read the document information dictionary, count XMP packets (on the catalog and on
any page, image or font) and /PieceInfo application data. pdf-lib writes every object it holds,
reachable or not, so removing a key would leave the old dictionary or XMP stream in the file;
before saving, every object the catalog and the information dictionary don't reach is deleted,
which also drops leftovers of earlier incremental saves. Remove takes out the information
dictionary, all XMP and all /PieceInfo; Edit rewrites the standard fields (empty removes them),
keeps custom entries, and removes the catalog's XMP because readers prefer it and would keep
showing the old values. Files are loaded without pdf-lib's automatic producer and date stamps.
E2E tests check the result with PDF.js, an independent reader, and search the raw bytes.

## D-074 — PDF page numbers: placed on the page as shown, standard font only (2026-12-23)
T011 draws the numbers with pdf-lib into the existing document, so forms, links, bookmarks and
metadata stay. Positions are computed on the page as a reader shows it, inside the crop box and
after /Rotate, then mapped back to page space with the text turned to read upright; unit tests
measure where PDF.js shows each number on plain, rotated (90/180/270) and cropped pages. Text uses
Helvetica, one of the 14 standard fonts every reader has, so no font file is added; it covers
Windows-1252 only, so letters such as Turkish ş, ğ, ı, İ and Cyrillic are refused with a clear
message while typing (a pure check, tested to agree with pdf-lib's encoder) instead of producing
missing glyphs. Embedding a Unicode font would need a font file and its license review.

## D-075 — PDF text watermark: drawn over the page, see-through, standard fonts (2026-12-23)
T012 draws the watermark with pdf-lib on top of each chosen page with its own opacity (an
ExtGState /ca), not underneath: scanned pages are opaque images and would hide anything drawn
below them. Layout is computed on the page as shown (crop box, /Rotate) like the page numbers
(D-074); "fit to page" picks the largest size at which the turned text block fits in 80% of the
page, and the repeated layout uses a staggered grid that covers the page edge to edge. Fonts are the
bold standard faces (Helvetica, Times, Courier), so the same Windows-1252 limit and message apply.
A watermark is content like any other text: it can't be switched off in a reader, but a PDF
editor can remove it; the FAQ says so rather than promising protection. The page numbers tool now
shares the tool frame (file, worker, preview, result) with this one in tools/pdf/stamp/StampFrame.

## D-076 — PDF image watermark: original bytes when possible, stored once (2026-12-23)
T013 shares the stamping frame and placement of D-074/D-075. PNGs (with their alpha as a soft
mask) and JPEGs whose EXIF orientation is upright go into the PDF byte for byte, with no
recompression. Other formats the browser can decode (WebP, GIF first frame, BMP, AVIF) and
sideways JPEGs are drawn upright on a canvas and saved as PNG, at most 4096 px on the longer side,
which is plenty for a mark; the tool says when it converted. The image is embedded once and every
page draws the same object, so the file grows by about the image's size whatever the page count.
The width is a share of the page width, reduced when the turned image would not fit inside the
margins. Unit tests follow PDF.js's operator list and transformation matrices to measure where
each image is shown on plain, rotated and cropped pages.

## D-077 — Duplicate and insert blank pages: added to the original document (2026-12-23)
T007 and T008 edit the document in place, unlike Extract or Reorder, which copy pages into a new
file and lose bookmarks and form fields (D-011). A duplicate is a new page dictionary
that points to the original's content streams and resources, so the file grows by a few hundred
bytes per copy; attributes inherited from the page tree (Resources, MediaBox, CropBox, Rotate) are
written onto the copy because it is inserted directly under the root. Link and other annotations are
cloned with /P set to the copy; form-field widgets are not (a field on two pages would be one value
edited in two places) and the result says which pages that affected; popups and structure-tree
entries are dropped from copies. A blank page takes the crop-box size and /Rotate of the page it
sits next to, or A4 / US Letter. Results are capped at 5000 pages. Both live in tools/pdf/stamp,
which now holds the in-place page edits, and share its frame, which gained result notes and a
page-scope control.

## D-078 — Crop and resize PDF pages: page boxes and one transformation (2026-12-23)
T009 sets each page's crop box from margins given on the page as shown (mapped through /Rotate),
and trims bleed, trim and art boxes to it. Cropping hides content; it does not remove it, and the
tool and FAQ say so plainly, pointing to redaction for confidential content. T010 fits each page's
visible area into the new size with one uniform scale, centred, by wrapping the page's content
streams in `q cm … Q`; the content-stream list is rebuilt per page, never edited in place, because
duplicated pages (D-077) share it. Media and crop boxes become the new size; annotation /Rect and
/QuadPoints are transformed the same way, so links and fields stay on their content. "Keep each
page's orientation" turns the paper to match each page as shown. Both edit the document in place.
Unit tests measure text positions with PDF.js before and after, on pages rotated 0/90/180/270.
The site tests' example of a planned tool moved from Crop PDF pages to Annotate PDF.

## D-079 — Spin wheel picker: draw first, then animate (2026-12-23)
T344 is built as its own page, unlike T341 (D-030): the released name picker gives a list, while
the wheel is a visual draw for a room or a projector, with removal of each winner. The winner is
drawn first with `randomBelow` (crypto.getRandomValues with rejection sampling), and the point
inside its slice is random too; the animation then turns the wheel so that point stops under the
pointer. The result never depends on frame timing or on where the animation happens to end. Unit
tests check that every target lands on the drawn slice and run a chi-square test on 40,000 spins;
the e2e test reads the final angle and checks that the announced winner is under the pointer.
With reduced motion the wheel turns without animation. Labels are drawn up to 60 entries (100 at
most); the winner is announced in a live region. Nothing is stored.

## D-080 — Email signature generator: one escaped table, no images (2026-12-23)
T349 builds the signature as one table with inline styles and web-safe fonts, the form that
Gmail, Outlook and Apple Mail keep when it is pasted. Every value is HTML-escaped; links are made
only from a plain email address (no `?`, `&` or `=`, so no extra mailto: headers), a phone number
(tel: with the digits) and an http(s) website, and a warning explains when a value stays plain
text. "Copy signature" writes text/html and text/plain with the Clipboard API, falling back to
copying the preview selection. Logos and photos are left out: recipients only see images hosted
online, and the tool uploads nothing. The preview is always on white, as in most email programs.

## D-081 — No public roadmap on the site (2026-12-23)
The owner decided that the site shows only what works: visitors come to get a task done, not to
read our plans. The roadmap page, its links in the header, footer and search, the "N more on the
roadmap" count on the home page and the planned-tool lists on category pages are removed.
Categories without a released tool are hidden everywhere (home, footer, sitemap) and have no page;
each appears on its own once its first tool ships. The backlog stays in the repository
(catalog/tool-catalog.json, docs/FEATURES.md, docs/ROADMAP.md) and the README counts, for us
only. `/roadmap/` now returns 404; nothing was published, so no redirect is needed. The `planned`
prop of CategoryCard and the unused message keys stay for older callers and are ignored.

## D-082 — Grade calculators: stated scales, no silent guesses (2026-12-24)
T426–T428 open the Student & Productivity category. The GPA calculator offers the common US 4.0
letter scale (A+ counted as 4.0) and the Turkish AA–FF 4.00 scale, both listed under the table,
plus grade points and marks out of 100 for schools that use other values; the Turkish page starts
on the Turkish scale. A row with credits and an unknown grade blocks the result with a message
instead of being skipped. The weighted grade averages over the weights entered and states the
weight still to come, so a half-finished course is not mistaken for a final grade. The final exam
calculator shows the needed score and the course grade with 0% and 100% on the final, and says
when the target is out of reach or already secured. Nothing is stored.

## D-083 — Electrical calculators: SI prefixes, rounding up to standard values (2026-12-24)
T489, T490 and T492–T495 open the 3D & Engineering category. Inputs accept SI prefixes and
resistor notation (4.7k, 4,7k in Turkish, 4k7, 2R2, 20m, 1M; lower-case m is milli and upper-case
M mega, as printed on parts), and results use the fitting prefix with four significant digits.
The LED resistor is rounded up to the next IEC 60063 E12 or E24 value, so the current never
exceeds the one entered, and the suggested rating is the next common wattage at least twice the
dissipation. Three-phase power uses the line-to-line voltage (√3·V·I·pf). A shared component
(`makeElectrical`) renders these calculators; the finance calculator is unchanged. T491 (resistor
colour code) needs its own band picker and is left for a later batch.

## D-084 — Geometry and mechanics calculators on the shared form calculator (2026-12-24)
T488 and T496–T500 use `makeCalculator`, which gains an optional note line under the results
(`ui.notes[key]`; string values are translated through `ui.options`, numbers are formatted for
the locale), used for the triangle type, gear direction and errors. Lengths are unit-free (the
result is in the unit typed) rather than adding a unit picker; density uses SI units (kg, m³,
kg/m³) and also states g/cm³. A triangle needs the two shorter sides to add up to more than the
longest; degenerate input is reported, not drawn.

## D-085 — CSS generators write plain, modern CSS (2026-12-24)
T358–T360 and T370–T372. Generators give a live preview and plain CSS text to copy or download
(`text/css`). Colours are validated with the existing colour parser and written as HEX when opaque
and as `rgb(r g b / a%)` otherwise; invalid colours block the output rather than producing broken
CSS. Gradient stops are sorted by position. Border radius uses the shortest valid shorthand. No
vendor prefixes: every property used is supported unprefixed by all current browsers. The type
scale names steps `--step-n` (base 0), a common convention, rather than heading names.

## D-086 — Colour tools and CSS playgrounds (2026-12-24)
T355, T356, T361, T363, T364 and T375. CMYK uses the simple profile-free formula and the page
says so: exact print values depend on the printer's ICC profile, which a browser tool can't know.
Palettes rotate the base hue (HSL) and keep the base colour first; tints and shades mix with white
and black in RGB. The colour name finder compares in OKLab (Ottosson 2020) and lists only the first
spelling of duplicate names (gray/grey). The flexbox playground writes only non-default container
properties and drops align-content when nothing wraps. Clip-path points are edited as numbers, not
by dragging, so they are keyboard and screen-reader friendly.

## D-087 — Colour vision simulation, dominant colours, grid and SVG path (2026-12-24)
T362, T366, T373 and T374. The simulator uses the Machado, Oliveira & Fernandes (2009) matrices at
full severity, applied in linear RGB (sRGB is decoded and re-encoded through lookup tables), and
relative luminance for achromatopsia; the page names the model and says it is a check, not a
diagnosis. Dominant colours use k-means with k-means++ seeding and a fixed seed on up to 20,000
pixels of a copy at most 400 px on its long side, so the same image always gives the same result;
mostly transparent pixels are skipped. The SVG path checker follows the SVG 2 path grammar
(including run-together arc flags); the viewBox comes from the browser's getBBox of the drawn path.

## D-088 — Everyday money and kitchen tools (2026-12-24)
T313, T317, T320, T321, T323 and T324. Sales tax adds stacked rates (state plus local) on top of
the price, unlike VAT, and rounds once on the whole purchase. Inflation is a scenario with one
constant rate, not a forecast, and says so. The trip splitter works in whole cents (largest
remainders get the leftover cents) and settles with the greedy largest-debtor/largest-creditor
method, at most n − 1 payments. Unit prices are compared only within one kind of unit (mass,
volume, count, length). Kitchen conversions use US cups and spoons, list a metric cup, and convert
volume ↔ mass with typical spooned-and-levelled densities that the page labels as typical.

## D-089 — Data inspection tools (2026-12-24)
T266, T267, T269, T270, T271 and T272. Missing values count empty or whitespace-only cells, and
optionally NA, N/A, NaN, null, none, -, ? and #N/A (case-insensitive). The profiler calls a column
numeric, true/false or date only when every filled cell fits; anything else is text, and it says so.
HTML tables are read by a small own tokenizer (no DOM, no fetching): comments, scripts and styles are
dropped, colspan/rowspan are expanded with the text in the first cell, and nested tables are listed as
their own tables. CSV → HTML escapes every cell. Unflattening refuses clashing keys (a.b and a.b.c)
rather than dropping data.

## D-090 — Security and privacy tools (2026-12-24)
T388, T389, T392, T393, T394 and T395. File encryption uses only the browser's Web Crypto API:
AES-256-GCM with a key from PBKDF2-SHA-256 (600,000 iterations, 16-byte random salt, 12-byte random
IV). The .tlya container is our own and is documented on the page (magic "TLYA", version, iteration
count, salt, IV, ciphertext with tag; inside, the original file name and bytes) so other tools can
read it. A wrong password and a damaged file give the same message, as GCM cannot tell them apart.
Password strength is an estimate, not zxcvbn (a new dependency would need approval): the password is
covered at minimum cost by recognised patterns and random characters, capped at its naive entropy;
the common-password list is short and compiled for the project. No password is ever sent or stored,
and there is no breach lookup. The CSP builder warns about unsafe-inline, unsafe-eval, missing
object-src/base-uri/default-src and directives ignored in meta tags.

## D-091 — Citation, agenda and decision tools (2026-12-24)
T436, T437, T438, T439, T445 and T446. Citations follow APA 7, MLA 9 and Chicago 17
(notes-bibliography, bibliography entries) for books, journal articles, web pages and chapters.
Titles are never re-cased automatically, because that breaks names and acronyms; the field hint
says which case each style expects. Citation wording stays in English as the styles define it.
"Copy with italics" puts HTML and plain text on the clipboard together. The bibliography sorter
uses the page locale's collation, skips leading The/A/An (and common European articles) and strips
old numbering. Agenda times wrap past midnight. The decision matrix uses weighted sums with a
shared rank for ties.

## D-092 — HTML, SQL and Markdown tools (2026-12-24)
T237, T241, T240 and T248, all own code. The HTML formatter and minifier change only whitespace
and comments: missing end tags are understood but never added, and pre, textarea, script and style
content is kept byte for byte. Conditional comments and `<!--!` comments survive minification.
The SQL formatter re-spaces tokens only (keyword case optional) and keeps strings, quoted
identifiers and comments; a "(" after a plain name keeps the spacing it was written with, so
`t (a, b)` and `my_func(x)` both stay right. The Markdown renderer escapes all raw HTML, keeps only
http, https, mailto, tel and relative links, and shows remote images as links in the preview so
viewing never contacts another server; the exported HTML keeps them. T249 (sandboxed HTML preview)
is not built: the site CSP sets `frame-src 'none'`, and relaxing it is an owner decision.

## D-093 — 3D mesh tools (2026-12-24)
T480, T481, T484, T485, T486 and T487, own code. STL is read as binary when the file size matches
the triangle count in its header, otherwise as ASCII; OBJ polygons are fanned into triangles and
negative indices are supported. Vertices are welded only when their coordinates are exactly
equal, so watertight checks never merge nearby but distinct points. Neither format stores units,
so tools ask for the model unit (millimetres by default). Binary STL headers never start with
"solid". The material estimate is geometric (shell = area × wall thickness, capped at the volume,
plus infill of the rest) and excludes supports, brims and purge lines; densities are typical values.
A tool page now lists the accepted extensions when a tool takes any file kind but names
extensions, instead of "Any file".

## D-094 — Paper, calendar, matrix and sample data generators (2026-12-24)
T442, T443, T325, T286, T273 and T274, own code plus pdf-lib (already a dependency). Paper is drawn
as vector lines in a PDF, so it prints sharply at any size; grids fit whole cells inside the
margin and are centred, and the page notes that it must be printed at 100 %. The calendar tool
reads the form's date and time in the device time zone and writes UTC instants, so imports show
the right time anywhere; all-day events use date values with an exclusive end, as RFC 5545
requires. Text is escaped and folded at 75 octets without splitting UTF-8 characters. Matrices use
the exact fraction type of the fraction calculator; decimals are only a display mode. Sample data
is generated from a seeded PRNG so the same seed and columns repeat exactly; names come from a
fixed list of common first and last names, e-mail addresses use the reserved example.com/.org/.net
domains (RFC 2606) and phone numbers the fictional 555-0100–0199 range, so no generated contact
can reach a real person. CSV downloads protect cells starting with = + - @ from formula injection.

## D-095 — PDF forms and links (2026-12-25)
T015, T016, T030 and T031, pdf-lib in a worker plus PDF.js for page text. pdf-lib draws field
appearances with Helvetica (Windows-1252 only). Values it can't draw, such as Turkish ş/ğ or
Cyrillic, are still stored, and the form is marked NeedAppearances so PDF viewers draw them; those
fields can't be flattened, so the fill tool refuses to flatten and names them instead of producing
blank fields. Flatten PDF forms redraws fields it can draw and keeps the file's own appearance for
the rest. Read-only fields and values that aren't one of a choice field's options are left
unchanged and reported. XFA forms aren't supported by pdf-lib; their AcroForm fields are used and
the page says so. Extract PDF links lists link annotations and, optionally, web and e-mail
addresses found in the page text; links are never opened or checked. A Unicode font (pending owner
decision) would let filled values with any letters be drawn and flattened.

## D-096 — 3D viewers and glTF converters (2026-12-25)
T476, T477, T478, T479, T482 and T483, own code (fflate for the ZIP output). The viewers use a small
WebGL 1 renderer written for Tulyra instead of a 3D library: flat-shaded triangles with two fixed
lights, drawn only when the view changes, with keyboard controls for accessibility and a PNG
snapshot. glTF models show each material's base colour; textures, animations, skins and
Draco/meshopt-compressed meshes aren't drawn, and the page says so. Models above 2 million
triangles aren't shown, to keep memory use bounded. Conversion between .gltf and .glb only moves
data between containers: buffers are merged into one binary chunk with 4-byte alignment and
buffer views re-pointed, images given by URI become buffer views, and everything else (meshes,
materials, animations, extensions) is copied unchanged. A missing .bin stops packing; a missing
texture keeps its external reference and is reported. No file is fetched from the network.

## D-097 — Scientific calculator, CSV pivot table and chart from CSV (2026-12-25)
T276, T268 and T275, own code with no new dependencies. The calculator parses expressions with a
small recursive-descent parser and never uses `eval` or `Function`. Powers bind tighter than unary
minus and are right-associative (−2^2 = −4, 2^3^2 = 512), juxtaposition multiplies (2π, 3(4)),
and sin, cos and tan of common angles in degrees return exact values. Results are rounded to 14
significant digits to hide floating-point noise and shown with up to 12. Turkish and Russian pages
take a decimal comma, with `;` separating function arguments; history lives only in page memory.
The pivot table groups by one or two row columns and optionally one column field (at most 100
distinct values are shown), with sum, count, average, min, max or distinct count, and row, column
and grand totals; non-numeric values are skipped and counted. Charts are SVG drawn by our own
renderer, which escapes all CSV text before it reaches the page, using the Okabe–Ito palette.
PNG export rasterises that SVG at 2× through a canvas. At most 2,000 rows are drawn.

## D-098 — SVG optimizer, favicon generator, social image resizer, OG image maker (2026-12-25)
T365, T367, T368 and T369, own code (fflate for ZIPs). The SVG optimizer uses its own small XML
tokenizer rather than SVGO, and only makes changes that keep the drawing: it never edits text,
`<style>` or `<script>` contents, keeps `<!--! … -->` notices, keeps a DOCTYPE that declares
entities, removes editor data only for Inkscape/Sodipodi prefixes or prefixes bound to a known
editor namespace URI, and leaves path data it can't fully parse untouched. Number rounding is
the one visible change, and the precision is the user's choice. Scripts are reported, not removed.
The favicon package has favicon.ico (16/32/48 px, uncompressed bitmaps for the widest support),
PNGs at 16, 32, 180, 192 and 512 px, site.webmanifest and an HTML snippet. The 180 px Apple icon is
always opaque because iOS shows transparency as black. SVG sources are rasterised in an `<img>`,
where scripts don't run, after their size is set from the viewBox. Social sizes are listed as
common recommendations, with a note that platforms change them, and platform names appear only as
text. The OG image is drawn with the visitor's system fonts, so Turkish and Cyrillic text works
without bundling a font.

## D-099 — Create and extract encrypted ZIP (2026-12-25)
T112 and T113, own code with no new dependency (fflate for deflate/inflate). Encryption is WinZip
AES (AE-1, or AE-2 for files under 20 bytes) with AES-256: PBKDF2-HMAC-SHA1 with 1000 iterations,
a random 16-byte salt per file, AES in WinZip's little-endian counter mode and a 10-byte
HMAC-SHA1 authentication code. SHA-1 and the iteration count are fixed by the format; changing
them would make the archive unreadable by 7-Zip, WinRAR and WinZip, so the strength rests on the
password, and the tool warns about short ones. PBKDF2 and HMAC use Web Crypto; the AES block
cipher is our own (checked against FIPS-197 vectors), because Web Crypto's AES-CTR only increments
a big-endian counter. Legacy ZipCrypto can be chosen when the recipient must use Windows Explorer,
with a plain warning that it is breakable. Archives were checked with 7-Zip, Info-ZIP unzip,
bsdtar and Python's zipfile, and archives made by 7-Zip are test fixtures. Extraction reads AES-128/
192/256 and ZipCrypto (store or deflate), checks the password verifier, the authentication code
and the CRC, and refuses PKWARE strong encryption. File names stay readable, as the ZIP format
requires, and the page says so. The archive is built in memory without ZIP64, so input is capped
at 1 GB.

## D-100 — Remove photo location and document metadata (2026-12-25)

**Tools:** T396 `remove-image-location-metadata`, T397 `remove-document-metadata`.

- **Location only, byte for byte.** T396 complements Remove EXIF metadata (which drops everything).
  It removes the EXIF GPS IFD in place (the pointer is dropped from IFD0, the GPS entries and their
  values are zeroed, so block lengths and offsets of other tags stay valid), blanks GPS properties
  in XMP with spaces (packet length unchanged) and, by default, blanks place names in XMP and the
  IPTC-IIM city, sublocation, province and country datasets. PNG chunk CRCs are recomputed. Pixels
  and all other metadata are copied unchanged, so there is no quality loss. Compressed XMP (PNG
  zTXt-style iTXt) and JPEG extended XMP can't be edited in place; the tool says so and points to
  Remove EXIF metadata.
- **Document properties, not content.** T397 rewrites only `docProps/core.xml`, the private fields
  of `docProps/app.xml` (Company, Manager, Template, TotalTime, HyperlinkBase, Application,
  AppVersion, DocSecurity; statistics stay), `docProps/custom.xml` (removed with its relationship
  and content-type override), Apple's `docProps/meta.xml`, and ODF `meta.xml`. The preview
  thumbnail is removed by default. Every other part is copied unchanged; ODF keeps `mimetype` first
  and stored. Title and subject can be kept. Names in comments and tracked changes are content: the
  tool lists them and asks the user to resolve them in their office app instead of editing
  documents it can't render. Password-protected (OLE) and legacy .doc/.xls files are refused with
  a clear reason.
- **Verification.** Unit tests on built JPEG/DOCX/ODT files; a DOCX written by macOS `textutil`
  was cleaned and read back by `textutil` with its text intact.

## D-101 — Flashcards and multiple-choice quizzes (2026-12-25)

**Tools:** T433 `flashcard-editor`, T434 `flashcard-quiz`, T435 `multiple-choice-quiz-builder`.

- **Interchange formats, no storage.** Decks import and export as tab-separated text (Anki's import
  and Quizlet's export format, with Anki `#separator:` header lines skipped), CSV with RFC 4180
  quoting, JSON and a Markdown table. Quizzes use JSON and Moodle's Aiken text format (one correct
  answer per question; questions with several are left out of the Aiken file and the user is told
  how many). Following ARCHITECTURE.md, card and question text is never written to localStorage:
  the pages say so and offer downloads. The editor hands its deck to the quiz in memory
  (`handOffFiles`) during client-side navigation.
- **Study method.** A missed card returns three cards later until answered correctly; the score
  counts cards known at the first attempt. Shuffling uses `crypto.getRandomValues`. Typed answers
  are compared after lower-casing (locale-aware), removing accents and punctuation, and treating
  dotless ı as i; alternatives split by `;`, `/` or `·` are accepted, and one edit in answers of
  five or more characters counts as "almost" (accepted). Users can always override a wrong verdict.
- **Scoring.** A multiple-choice question with several correct options counts as right only when
  exactly those options are chosen.
- **Limits.** 2,000 cards, 500 questions, 8 options, 2,000 characters a field, 5 MB imports.

## D-102 — Printable planners through the browser's print engine (2026-12-25)

**Tools:** T430 `weekly-planner`, T431 `daily-task-checklist`, T432 `habit-tracker`,
T441 `cornell-notes-template`, T444 `printable-calendar`.

- **Browser print instead of pdf-lib.** These sheets carry localized day and month names and user
  text in any script. pdf-lib's standard fonts can't draw ş, ğ, ı, İ or Cyrillic, and an embedded
  Unicode font still awaits the owner's choice (D-095). The sheets are therefore laid out in
  millimetres as HTML and printed by the browser, whose fonts cover every script; "Save as PDF"
  yields a PDF. This needs no new dependency and no font file.
- **Print isolation.** A copy of the sheet is portalled to `<body>` as `[data-print-root]`; a print
  stylesheet in `globals.css` hides every other body child only when such a root exists, sets
  `@page` to the chosen paper (A4 or Letter, orientation per tool) with zero margins, and breaks
  pages per sheet. On screen the same pages are shown scaled to fit as a preview. Sheets use fixed
  ink colours, so dark mode doesn't affect printing.
- **Dates.** Calendar arithmetic runs in UTC on plain year-month-day values; names come from `Intl`
  in the page language; the default week start follows `Intl.Locale` week info (fallback: Sunday
  for English, Monday otherwise) and can be changed; week numbers are ISO 8601. The default paper is
  Letter for English and A4 otherwise. No holiday data is bundled; users add events themselves.
- **Verification.** End-to-end tests print each tool with Chromium's PDF printer and check page
  count, page size and text (including Turkish and Russian), and that site navigation isn't printed.

## D-103 — Resume and invoice builders (2026-12-25)

**Tools:** T449 `resume-template-builder`, T450 `invoice-template-builder`.

- **Flowing print documents.** The print sheet from D-102 moves to
  `components/tool-ui/PrintSheet.tsx` and gains a "flow" mode: the document is one block at paper
  width with 14 mm `@page` margins, so the browser paginates it; entries and invoice rows carry
  `break-inside: avoid`, table headers repeat, and the preview marks page breaks. Paper sizes live in
  `lib/print/paper.ts`. Printed text stays real text (selectable, readable by applicant tracking
  systems), and contact lines that are e-mail addresses, phone numbers or web addresses become links.
- **Resume.** Three templates (classic, modern with a sidebar for list sections, compact), four accent
  colours, optional photo (JPEG/PNG/WebP up to 5 MB, kept as a data URL in memory), free sections of
  entries or lists, and a localized example. Drafts are saved to and opened from JSON files; nothing
  is stored in the browser.
- **Invoice arithmetic.** Quantities, prices, rates and the discount are read as decimals in the page
  locale and held as BigInts scaled by 10^6. Each line is rounded half away from zero to the
  currency's minor unit (from `Intl`: 2 for EUR, 0 for JPY, 3 for KWD) after the discount; tax is
  computed once per rate on the lines with that rate. The page states that it is a template, not a
  registered e-invoice (e-Fatura/e-Arşiv in Türkiye). Logo up to 2 MB; drafts as JSON.

## D-104 — Kanban board and project timeline (2026-12-25)

**Tools:** T447 `project-timeline-maker`, T448 `kanban-board`.

- **Nothing kept in the browser.** Boards and plans live in memory; the page says so and offers files:
  boards as JSON or a Markdown checklist (`## Column`, `- [ ] card (YYYY-MM-DD)`, notes indented, cards
  in the last column ticked), which also opens back, and plans as CSV. This follows ARCHITECTURE.md
  (only tool slugs in localStorage).
- **Moving cards.** Native drag and drop on desktop (a drop on a card inserts before it), and buttons
  on every card for previous/next column and up/down, which is the keyboard and touch path. Labels use
  the Okabe–Ito palette and always carry an accessible name.
- **Gantt chart.** Own SVG layout: the scale is days up to six weeks, weeks (Mondays) up to 245 days,
  months beyond; a task that starts and ends on the same day is drawn as a milestone; groups share a
  colour; an optional dashed line marks today. The on-screen chart keeps its natural size and scrolls;
  SVG and PNG (2×) downloads use the same drawing, and printing fits it on one landscape page.
- **CSV import.** A header naming name/task/title, start/begin and end/finish/due is required;
  progress and group/phase are optional; comma, semicolon and tab are detected. Rows without a name or
  valid ISO dates are skipped and counted. Up to 150 tasks.

## D-105 — PDF to JPG, text search, page thumbnails and image extraction (2026-12-25)

**Tools:** T027 `pdf-to-jpg`, T029 `extract-pdf-images`, T032 `pdf-page-thumbnails`, T033 `pdf-text-search`.

- **PDF to JPG** is a mode of the shared page tool, next to PDF to PNG: same page selection, DPI
  choices and ZIP naming; pages are drawn on white and encoded at JPEG quality 0.92.
- **Text search** reads each page's text with PDF.js once, then searches in memory as the user
  types. Matching folds case (dotted İ to i) and, by default, accents (é → e, ı → i) character by
  character with a map back to the original text, so results show the real words with 60 characters
  of context. Whole-word matching uses Unicode letters and digits. At most 5000 matches are kept; the
  page lists 1000 and the CSV has all. A PDF without a text layer is reported as such.
- **Page thumbnails** draw each page to fit a square cell (160, 240 or 360 px) and compose sheets of
  12–96 pages on a canvas with page numbers and the file name, as PNG or JPG; several sheets come as a
  ZIP. Splitting keeps each canvas within browser limits.
- **Image extraction** walks each page's operator list and takes the image objects PDF.js has
  already decoded (ImageBitmap or raw 1-bit, RGB or RGBA pixels), so every filter PDF.js supports
  works and soft masks become transparency. Images are re-encoded at their stored pixel size as PNG
  (exact pixels) or JPG (on white); original JPEG bytes are not passed through. Images under 32 px and
  exact duplicates (SHA-256 of the encoded image) can be skipped; images over 50 megapixels are skipped.
- **Registry.** Outputs with several formats are written `.png/.jpg/.zip` so the tool page shows
  "PNG/JPG/ZIP"; the printable tools from D-102 to D-104 now list `.pdf` without an English note.

## D-107 — WebP to PDF (2026-12-25)

**Tool:** T036 `webp-to-pdf`, a third page of the Images to PDF tool (D-015) next to JPG and PNG to PDF.

- PDF can't hold WebP, and pdf-lib has no WebP decoder. Rather than add a WebP library, the browser
  decodes each image (createImageBitmap) and a canvas re-encodes it: **lossy WebP without
  transparency → JPEG at quality 0.92**, everything else (lossless, or with an alpha channel) →
  **PNG**, which keeps exact pixels and transparency (as a soft mask). The engine stays pure: it
  takes a `decodeWebp` function, supplied by the worker or the main-thread fallback, and Node tests
  pass a stub.
- The WebP header is read without decoding ("VP8 ", "VP8L" and "VP8X" chunks) for the pixel size
  shown in the list, the 50-megapixel limit shared with PNG, and the lossy/alpha choice above.
- Animated WebPs give their first frame (the FAQ says so).
- WebP keeps its own page rather than joining JPG/PNG to PDF, so each format keeps its own search
  page and the existing pages are unchanged.

## D-108 — Audio tools on the Web Audio API, WAV output (2026-12-25)

**Tools:** T152 `mp3-to-wav`, T161 `trim-audio`, T163 `normalize-volume`, T166 `fade-audio-in-and-out`,
T167 `reverse-audio`, T169 `convert-stereo-to-mono`, T170 `change-audio-sample-rate`. The first
tools in the Audio category.

- **No new dependency.** Browsers decode MP3, WAV, Ogg (Vorbis, Opus) and FLAC with
  `decodeAudioData`, and an `OfflineAudioContext` resamples with the browser's own resampler. They
  can't encode compressed audio, so every result is a **WAV** file (16-bit or 24-bit PCM, or 32-bit
  float) written by our own code; the FAQ says so and why files are larger. FFmpeg.wasm and MP3/FLAC
  encoders stay candidates for a later decision (and would need approval).
- **Sample rate kept.** `decodeAudioData` resamples to its context's rate, so the header is read
  first (WAV `fmt `, FLAC STREAMINFO, MP3 frame header after any ID3 tag, Ogg Vorbis/Opus header)
  and the file is decoded in a context at that rate.
- **Memory limit.** Decoded audio is 32-bit floats, so at most 20 minutes of 48 kHz stereo
  (115.2 million samples, about 460 MB) is decoded. The length is estimated from the header before
  decoding (exact for WAV and FLAC; Xing/VBRI frame count or bitrate for MP3; last Ogg page's
  granule position) and checked again after.
- **Exact PCM round trip.** Chromium maps 16-bit samples to floats as x/32767 above zero and x/32768
  below, so the encoder scales the same way: unchanged PCM samples come back identical.
- **Edits** are pure functions on Float32Arrays (unit-tested in Node): trim to the sample; linear or
  raised-cosine fades; reverse; mono as the average of the channels (never clips); and **peak**
  normalization to −0.1, −1, −3 or −6 dBFS (one gain for the file; the FAQ explains that this is not
  loudness normalization).
- Recording from the microphone (T175) is not possible while the site's Permissions-Policy turns
  the microphone off, and stays planned.
- MP3 detection requires a layer III frame header (or ID3 tag), so AAC (ADTS) files are not taken
  for MP3. The e2e test builds valid silent MP3 frames itself, since no MP3 encoder is available.

## D-109 — Test tones, waveform viewer, merge audio, remove silence (2026-12-25)

**Tools:** T171 `generate-test-tone`, T172 `audio-waveform-viewer`, T162 `merge-audio`,
T168 `remove-audio-silence`, on the audio engine of D-108 (no new dependency).

- **Test tones** are calculated directly: sine, square, triangle and sawtooth (naive, not
  band-limited, as test generators usually are) and uniform white noise from a seeded xorshift
  generator. Sweeps are linear or logarithmic with continuous phase. A 5 ms fade at each end prevents
  clicks. Level is the peak in dBFS; the page asks people to turn the volume down first, and
  frequencies must stay below half the sample rate.
- **Waveform viewer** shows a min/max waveform per channel, duration, sample rate, peak and RMS (overall
  and per channel) and the number of samples at full scale. The waveform downloads as an SVG
  (1600 px wide, 200 px per channel) or a PNG drawn from that SVG.
- **Merge audio** decodes up to 20 files, converts them to the first file's sample rate with the
  browser's resampler, copies mono to every channel when others have more, and joins them back to
  back, with silence between, or with an equal-power crossfade (no longer than the shortest file).
  The total stays within the D-108 memory limit.
- **Remove silence** measures RMS over all channels in 10 ms windows. A stretch is silent when every
  window is below the threshold (−60 to −30 dBFS) for at least the minimum length; the stretches are
  dimmed on the waveform before anything is cut. A chosen amount (0–0.5 s) is kept at each edge next
  to sound, and the cut can be limited to silence at the start and end.

## D-110 — Audio speed, pitch and spectrum viewer (2026-12-25)

**Tools:** T164 `adjust-audio-speed`, T165 `adjust-audio-pitch`, T173 `audio-spectrum-viewer`.
Own code in `tools/audio/dsp.ts`, no new dependency.

- **Speed** (0.5× to 2×) keeps the pitch by default with WSOLA: 30 ms Hann frames overlapped by half,
  each placed within ±8 ms of its nominal position where it best correlates with the natural
  continuation of the previous frame (searched on the channel mix, applied to every channel). The
  "like a tape" option plays the audio at the new rate through the browser's resampler
  (`playbackRate` in an `OfflineAudioContext`), so pitch follows speed. A phase vocoder was not
  chosen: WSOLA keeps transients and speech clearer at these ratios and is much simpler to check.
- **Pitch** (±1 to 12 semitones) stretches by the frequency ratio with WSOLA and then plays the
  result back at that ratio, which moves the pitch and restores the length. It does not preserve
  formants, and the FAQ says large shifts can sound artificial.
- The stretch runs on the main thread but yields every 40 ms and shows a percentage, so the page
  stays responsive; the D-108 sample limit applies to the output.
- **Spectrum viewer** uses our own radix-2 FFT (checked against a direct DFT) with a Hann window,
  scaled so a full-scale sine reads 0 dBFS. It draws an 800-column spectrogram of the channel mix on
  a canvas (logarithmic or linear frequency, adjustable floor, a perceptually ordered colour map), an
  average power spectrum, and the strongest frequency with parabolic interpolation between bins.
  The spectrogram downloads as an 800 × 320 PNG.

## D-111 — Edit audio metadata (2026-12-25)

**Tool:** T174 `edit-audio-metadata`. Own code in `tools/audio/tags.ts`, no new dependency.

- **Tags only.** The tool rewrites the tag part of the file and copies the audio bytes exactly: no
  decoding, no re-encoding, no quality loss. Seven fields (title, artist, album, year, track, genre,
  comment) and a front-cover picture (JPEG or PNG, up to 10 MB).
- **MP3:** reads ID3v2.2, 2.3 and 2.4 (tag-level and frame-level unsynchronisation, extended
  headers, Latin-1/UTF-16/UTF-8 text, numeric ID3v1 genres) and ID3v1 as a fallback. Writes ID3v2.3,
  the version every phone, music app and Windows reads (Latin-1 text, UTF-16 with BOM when needed),
  or ID3v2.4 with UTF-8 when the file already had 2.4. Other frames (lyrics, other pictures,
  chapters…) are copied when the tag is the same version and not unsynchronised; ID3v2.2 and
  unsynchronised tags are rare, and their extra frames are not kept. Compressed or encrypted frames
  are not read. A trailing ID3v1 tag is removed, because it could only hold stale, truncated text.
- **FLAC:** Vorbis comments (TITLE, ARTIST, ALBUM, DATE, TRACKNUMBER, GENRE, COMMENT; DESCRIPTION and
  YEAR are read too) and a type-3 PICTURE block with the image size. STREAMINFO stays first, other
  blocks and other comments (ReplayGain…) and the vendor string are kept, old padding is replaced by
  1 KB.
- **WAV:** a LIST/INFO chunk (INAM, IART, IPRD, ICRD, ITRK, IGNR, ICMT) in UTF-8, read as UTF-8 or
  Latin-1; other INFO entries are kept and the RIFF size is updated. WAV has no standard cover field,
  and the page says so. Ogg files are not offered: rewriting their comment header means repaging
  the stream and recomputing every page checksum.
- **Verification.** Unit tests round-trip every format; files written by the tool were read back by
  macOS `afinfo` (CoreAudio) with all fields, including Turkish characters, and a real FLAC still
  decoded to its full length.

## D-112 — Own FLAC encoder: WAV to FLAC and MP3 to FLAC (2026-12-25)

**Tools:** T159 `wav-to-flac`, T154 `mp3-to-flac`. Own code in `tools/audio/flac.ts`, no new
dependency (the MP3/FLAC encoder libraries awaiting approval are not needed for FLAC).

- **Encoder.** Written from RFC 9639 and limited to the streamable subset every decoder supports:
  fixed 4096-sample blocks, frame headers with coded sample rates, CONSTANT, VERBATIM, FIXED (orders
  0–4) and LPC subframes (orders 2–12, Tukey-windowed autocorrelation, Levinson-Durbin, coefficients
  quantized to 14 or 15 bits with a non-negative shift), Rice coding (parameters up to 30, RICE2 when
  any exceeds 14) with partition orders up to 8, and the best of left/right, left/side, right/side
  and mid/side for stereo. The candidate with the fewest estimated bits is written. STREAMINFO
  carries the MD5 of the audio (the existing `Md5` class), and a Vorbis comment with the vendor
  string and 1 KB of padding follow, so tags can be added later without rewriting the file.
- **Lossless input.** WAV is read by our own PCM reader (`tools/audio/wav-pcm.ts`), not the browser's
  decoder, so 8/16/24-bit integer WAV (including WAVE_FORMAT_EXTENSIBLE) converts bit for bit.
  32-bit integer and float WAV become 24-bit, as FLAC stores integers up to 24 bits in the subset,
  and the page says so. MP3 is decoded by the browser and written at 16 or 24 bits, with a plain
  note that FLAC can't restore what MP3 removed.
- **Verification.** Unit tests decode every output with a small independent decoder written from the
  RFC and compare all samples and the MD5 (16/24/8-bit, silence, full-scale extremes, odd rates,
  six channels). Files decode bit-identically with macOS `afconvert`, and e2e tests decode them with
  Chromium. Sizes are within about 0.3% of Apple's FLAC encoder on the test music.
- **Speed.** About 2 seconds per minute of 44.1 kHz stereo on a laptop. It runs on the main thread
  with yields and a percentage; "Smaller, slower" tries LPC up to order 12 for about 1% smaller
  files.

## D-113 — Word documents: DOCX to TXT and HTML, extract images, TXT to DOCX (2026-12-25)

**Tools:** T179 `docx-to-txt`, T183 `docx-to-html`, T200 `extract-docx-images`, T181 `txt-to-docx`, the
first tools in the Office & documents category. Own code in `tools/office/`, no new dependency.

- **Reading.** `xml.ts` is a small forgiving XML/XHTML parser (entities, CDATA, no DTDs and no
  external entities, so nothing is ever fetched); it will also serve the EPUB tools. `docx.ts`
  follows the package relationships to the main part and reads paragraphs, runs (bold, italic,
  underline, strike, superscript, subscript), tabs and breaks, hyperlinks, tables with column spans,
  content controls and inline images. Headings come from paragraph styles named "heading N" or
  "Title", or with an outline level, following `basedOn`; lists come from numbering.xml (bullet or
  numbered, by level). Tracked changes read as accepted, like Word's "No markup" view. Headers,
  footers, footnotes, comments and text boxes are outside the main text and are left out; the page
  says so. Word 97–2003 `.doc` (OLE) files get a specific message asking to save as .docx.
- **HTML.** Semantic and escaped: `<h1>`–`<h6>`, nested `<ul>`/`<ol>`, `<table>` with `colspan`,
  inline formatting, only `http(s):` and `mailto:` links. Raster images (PNG, JPEG, GIF, BMP, WebP)
  are embedded as data URIs by default; SVG, EMF and WMF are left out (SVG could carry scripts,
  metafiles don't display). Because the generator escapes everything, the in-page preview renders
  the same body directly; the CSP already allows `data:` images.
- **Images.** Every file in `word/media/` is offered byte for byte, singly or as a stored ZIP.
- **Writing.** `write-docx.ts` builds a minimal valid package (content types, relationships, styles
  with the chosen font, size and language, document, core properties) with fflate. Paragraphs come
  from blank lines or from every line; tabs become `<w:tab/>` and spaces are preserved; characters
  XML 1.0 forbids are removed. A4 with 2.5 cm margins. Output is reproducible (fixed timestamps).
- **Verification.** Unit tests use a package shaped like Word's (styles, numbering, hyperlinks,
  tables, drawing, tracked changes, content controls) and read back our own DOCX output. macOS
  `textutil` reads our DOCX correctly, and our reader extracts the text of DOCX files written by
  `textutil`.

## D-114 — EPUB to TXT and EPUB to HTML (2026-12-25)

**Tools:** T192 `epub-to-txt`, T193 `epub-to-html`. Own code in `tools/office/epub.ts` on the XML parser
from D-113; no new dependency.

- **Reading.** `META-INF/container.xml` names the package document; its manifest and spine give the
  chapters in reading order (EPUB 2 and 3; percent-encoded and relative paths resolved). Chapters
  are parsed in forgiving XHTML mode, so slightly malformed books still open. Title, authors and
  language come from the Dublin Core metadata.
- **DRM.** A book whose `encryption.xml` encrypts anything other than fonts is refused with a plain
  message; font obfuscation (IDPF/Adobe), which only scrambles embedded fonts, is accepted. Nothing
  is ever decrypted.
- **Text.** Block elements become lines and paragraphs, whitespace collapses as in a browser
  (`<pre>` kept), list items get "•" with indentation, table cells are tab-separated and images are
  replaced by their alt text. Scripts, styles, SVG, MathML and form controls are skipped.
- **HTML.** Built from a whitelist of semantic elements with no attributes except generated ids,
  `colspan`, `href` and `src`: no scripts, styles, classes, event handlers or forms survive. Each
  chapter is a `<section id="cN">`; ids are prefixed per chapter and links between chapters and to
  footnotes are rewritten to them; only `http(s):`, `mailto:` and internal links are kept. Raster
  images are embedded as data URIs (optional). A small readable stylesheet replaces the book's.
  The page shows a text preview, so no book markup is rendered in the site itself.
- **Verification.** Unit tests cover metadata, spine order (including `linear="no"` items, which are
  kept), whitespace, nested lists, link rewriting, sanitising and DRM; e2e tests convert a book in
  both projects and render the saved HTML in the browser.

## D-115 — CSV to XLSX and XLSX to CSV with an own SpreadsheetML reader and writer (2026-12-25)

**Tools:** T253 `csv-to-xlsx`, T254 `xlsx-to-csv`. Own code in `tools/office/xlsx.ts`; CSV parsing and
writing reuse `tools/data/csv.ts`. No new dependency (no SheetJS).

- **Reading.** Workbook relationships lead to the sheets (chartsheets skipped), shared strings
  (rich text joined, phonetic runs skipped), inline strings, booleans (TRUE/FALSE), errors (#N/A…),
  ISO dates (`t="d"`) and cached formula results. Formulas themselves are not evaluated: the value
  Excel last saved is what the cell shows, and the page says so. Numbers are written at Excel's
  15 significant digits (`0.30000000000000004` → `0.3`) in plain notation. Cells whose style uses
  a built-in date format (14–22, 45–47) or a custom format with date/time tokens (outside quotes,
  escapes and `[colour]` sections) become `YYYY-MM-DD`, `YYYY-MM-DD hh:mm:ss` or `hh:mm:ss`,
  honouring the 1904 date system and Excel's 1900 leap-year bug; serial numbers are an option.
  Rows are padded to a rectangle; trailing empty rows are dropped. A 5-million-cell guard protects
  the tab. Password-protected workbooks (OLE containers) get their own message.
- **Writing.** A minimal valid workbook: shared strings, a bold style, optional frozen header row
  and column widths fitted to the content. With "numbers" on, only plain decimal notation of at
  most 15 significant digits becomes a number, so IDs with leading zeros, long codes and anything
  with separators stay text; an optional decimal-comma mode accepts `12,50` (no thousands
  separators). Cells starting with `=` are always stored as text, never as formulas. Sheet names
  are made valid and unique (31 characters, no `[]:*?/\`). Output is reproducible.
- **CSV output.** RFC 4180 quoting via `writeCsv`, CRLF line ends, a UTF-8 BOM by default (Excel
  needs it to read non-ASCII text), comma, semicolon, tab or pipe; one sheet or every sheet as a ZIP.
- **Verification.** Unit tests use a workbook shaped like Excel's output (shared and rich strings,
  inline strings, styles with built-in and custom date formats, formulas with cached values,
  errors, merged cells, sparse rows, 1904 dates) and round-trip our own output; e2e tests convert in
  both directions and back.

## D-116 — Compare DOCX documents (2026-12-25)

**Tool:** T199 `compare-docx-documents`. Own code in `tools/office/docx-compare.ts` on the DOCX reader
(D-113) and the Myers diff that powers the text diff; no new dependency.

- **What is compared.** The main text, one line per paragraph, list item or table row (as the DOCX to
  TXT tool extracts it). Paragraphs are aligned with the line diff; inside an edited paragraph the
  words are diffed again. Options ignore case and spacing; spacing is ignored by default because
  Word documents often differ only in double spaces. Formatting, images, headers, footers and
  comments are not compared, and the page says so; tracked changes read as accepted.
- **Inline changes.** The word-level view is built from one Myers pass over both token lists rather
  than by zipping the two sides' segments, because equal runs can be grouped differently on each
  side when only one side changed; a unit test covers that case.
- **Report.** A self-contained HTML redline (deletions struck through in red, insertions underlined
  in green, changed paragraphs marked), with or without the unchanged paragraphs; everything is
  escaped. The page lists at most 2,000 paragraphs; the report has all of them.

## D-117 — HTML to DOCX and a general DOCX writer (2026-12-25)

**Tool:** T182 `html-to-docx`. Own code: `tools/office/html-to-docx.ts` turns HTML into the document
model the DOCX reader produces (D-113), and `tools/office/docx-writer.ts` writes that model as a DOCX
package; no new dependency.

- **Writer.** Real heading styles (`Heading1`–`Heading6` with outline levels, so Word's navigation
  pane and table of contents work), Quote and Code paragraph styles, run formatting, hyperlinks as
  external relationships, bulleted and numbered lists through one numbering instance per list (each
  numbered list restarts at 1), bordered tables with column spans (short rows are padded to the grid)
  and inline PNG, JPEG and GIF images at 96 dpi, scaled down to the text width. Fixed timestamps keep
  the output reproducible. macOS `textutil` and our own reader both read the result back.
- **HTML.** Parsed with the forgiving XHTML parser in HTML mode. Scripts, styles, forms, media and
  embedded frames are dropped and never run. Only `http(s):` and `mailto:` links are kept. Images are
  included only when they are `data:` URIs; images at other addresses are counted, reported and
  replaced by their alt text, because fetching them would contact other servers. CSS is read only
  for alignment, bold, italic, underline and strikethrough.
- The document model gained optional writer-only fields (`mono` on runs, `quote` and `code` on
  paragraphs); the reader never sets them, so existing callers are unchanged.

## D-118 — DOCX to ODT and ODT to DOCX (2026-12-25)

**Tools:** T177 `docx-to-odt`, T178 `odt-to-docx`. Own code in `tools/office/odt.ts`: an ODT reader
and writer on the same document model as the DOCX reader (D-113) and writer (D-117); no new
dependency.

- **Reader.** Follows the paragraph and text styles in `styles.xml` and `content.xml` (with parent
  styles) for bold, italic, underline, strikethrough, super/subscript, monospace fonts and
  alignment; list styles decide bullets or numbers per level, nested lists keep their level; tables
  handle header rows, row groups, column spans and repeats (capped at 100, trailing empty cells
  dropped); images in frames come from `Pictures/`, caption frames contribute their text box as
  paragraphs. ODF white-space rules apply (`text:s`, `text:tab`, `text:line-break`). Footnote bodies,
  comments, tracked deletions and bookmarks are skipped; footnote marks stay as superscript.
  Encrypted packages (manifest `encryption-data`) and other OpenDocument types are refused.
- **Writer.** OpenDocument 1.3: `mimetype` first and stored, manifest, `content.xml` with generated
  automatic styles, `styles.xml` with Heading 1–6 (outline levels), Quotations, Preformatted Text,
  Table Contents and link styles, A4 page, the chosen font and the page language. Runs of spaces are
  written as `text:s` so they survive. Lists are rebuilt as nested `text:list` elements from the
  flat model; each top-level list restarts numbering.
- **Checked against another implementation.** macOS `textutil` reads the written ODT (headings,
  nested bullets, numbering, links, tables), and our reader reads ODT files written by `textutil`.
- **Honest limits.** Fonts, colours, page layout, headers, footers, footnotes and comments are not
  carried over, and the page says so; images other than PNG, JPEG and GIF are left out and counted.

## D-119 — RTF to DOCX (2026-12-25)

**Tool:** T180 `rtf-to-docx`. Own code in `tools/office/rtf.ts`: an RTF 1.x reader into the shared
document model, written by the DOCX writer (D-117); no new dependency.

- **Text.** A byte-level tokenizer (control words, symbols, `\'hh`, `\uN` with the `\uc` fallback
  skip, `\bin`). Bytes are decoded with the font's `\fcharset` (Turkish 162, Cyrillic 204, Central
  European 238, CJK and others) or the document's `\ansicpg`, through the browser's TextDecoder.
- **Structure.** Heading levels come from the style sheet (`heading N`, `Title`, `\outlinelevel`) or
  the paragraph's own `\outlinelevel`; Word list tables (`\listtable`, `\listoverridetable`,
  `\levelnfc`) decide bullets or numbers per level, and old `\pn` paragraphs are read too; tables
  come from `\cell`/`\row` with horizontal merges (`\clmgf`/`\clmrg`); `HYPERLINK` fields become
  links and other fields show their result; PNG and JPEG pictures are embedded (the metafile copy
  Word adds in `\nonshppict` is ignored, other lone metafiles and bitmaps are counted as skipped).
  Headers, footers, footnotes, comments, bookmarks and unknown `\*` destinations are skipped; group
  depth is capped at 2,000.
- **Checked against another implementation.** RTF written by macOS `textutil` reads back with the
  same text, lists and table as the HTML it came from.
- **Also fixed:** adjacent runs with the same formatting were never merged in the HTML and ODT
  readers (a key-order-sensitive comparison); a shared `sameFormat` helper now does it.
- The ODT conversion page (`OdtConvertTool`) serves this tool too; the document model gained an
  optional `skippedImages` count for pictures a reader could not include.

## D-120 — XLSX to ODS and ODS to XLSX (2026-12-25)

**Tools:** T186 `xlsx-to-ods`, T187 `ods-to-xlsx`. Own code in `tools/office/ods.ts` (ODS reader
and writer) on the SpreadsheetML reader and writer of D-115; no new dependency.

- **Values with their types.** The shared model stays sheets of cell text (numbers as plain decimals,
  dates as ISO text, times as `HH:MM:SS`, booleans as TRUE/FALSE). With "keep types" on (the
  default) both writers turn these back into typed cells: ODS `float`, `date`, `time` and `boolean`
  cells with ISO date/time display styles, and XLSX numbers, date serials with `yyyy-mm-dd`,
  `yyyy-mm-dd hh:mm:ss` and `[hh]:mm:ss` formats, and logical cells. Leading zeros, very long digit
  strings and impossible dates (2023-02-29) stay text; the header row is always text.
  `writeXlsx` gained the optional `dates` and `booleans` options; existing callers are unchanged.
- **ODS reading.** Percentages and currency amounts are read as their numbers, formulas as their
  cached values, covered (merged) cells as empty, and ODF white-space rules apply to cell text.
  LibreOffice stores the unused part of a sheet as huge repeated empty rows and columns; empty
  repeats are only materialised when a filled cell follows, so a normal file never expands to a
  million rows. The 5 million cell limit of D-115 applies.
- **Also fixed in the XLSX reader:** time-only and duration formats (`h:mm`, `[hh]:mm:ss`, `mm:ss`)
  were shown as dates ("1900-01-01 02:05:09" for 26:05:09); they now read as elapsed `HH:MM:SS`.
- Formatting, number formats, merged cells, charts, images and comments are not carried over, and
  the page says so. Encrypted workbooks and binary `.xls` files are refused with an explanation.

## D-121 — FB2 to EPUB (2026-12-25)

**Tool:** T195 `fb2-to-epub`. Own code in `tools/office/fb2.ts` (FictionBook 2 reader and EPUB
writer) on the shared XML parser; fflate reads `.fb2.zip` and writes the EPUB container. No new
dependency.

- **Reading.** Plain `.fb2` and `.fb2.zip`. The text encoding comes from the byte-order mark or the
  XML declaration (windows-1251 and KOI8-R are common in older books) through `TextDecoder`.
  Embedded binaries are kept only when their bytes are really PNG, JPEG, GIF or SVG, whatever
  the declared content type says.
- **Writing EPUB 3** with an EPUB 2 NCX for older readers: `mimetype` first and stored, a cover page
  and `cover-image` when the FB2 names one, a title page with authors and annotation, one chapter
  per top-level section (content before the first section gets its own page), nested sections as
  lower headings, and notes bodies as an endnotes chapter linked with `epub:type="noteref"`.
  Contents go three levels deep. Ids with spaces are normalised and generated heading ids never
  collide with the book's own ids.
- The identifier is a stable `urn:uuid` derived from the FB2 document id (or title, authors and
  text length), so converting the same book twice gives the same identifier.
- Generated page names (Contents, Notes, Cover, Title page) use the page language. FB2 custom
  styles and fonts are not carried over, and the page says so.
- Checked: every package file of the output is well-formed XML, and the EPUB reader of D-111
  reads the result back. Also on this branch, the XLSX/ODS converter's drop area now takes a single
  file and turns compact after loading, like the other converters.

## D-122 — Add handwritten signature to PDF (2026-12-25)

**Tool:** T017 `add-handwritten-signature`. Engine `tools/pdf/stamp/signature.ts` (pdf-lib) in the
existing PDF stamping worker; no new dependency.

- **Three ways to make the signature:** draw it on a pad (mouse, finger or pen, with undo), type
  it (rendered on a canvas with a handwriting or serif-italic system font), or use a scan or
  photo through the image path of the image watermark (D-076). Drawn and typed signatures
  become a PNG of the ink only, cropped to its bounds at three times the pad resolution, with a
  transparent background, in black or blue ink.
- **Placement:** a PDF.js preview of the chosen page (the last page by default); click or drag to
  move the signature, arrow keys to nudge it (Shift for bigger steps), a slider for its width.
  The position is the signature's centre as a share of the page as shown, so it lands where the
  preview showed it on rotated and cropped pages too, and it is kept inside the page. Sign that
  page only or the same spot on every page; the image is stored once.
- **Honest wording:** the page and FAQ say it adds a picture of a signature, not a
  certificate-based digital signature. Nothing about the signature is stored after the page closes.
- `usePageThumb` and `useSizes` of the crop tool are now exported (with an optional thumbnail size)
  and shared with this tool.

## D-123 — Compress PDF in the browser (2026-12-25)

**Tool:** T020 `compress-pdf`. Engine `tools/pdf/compress/compress.ts` (pdf-lib and fflate) in its
own worker; images are re-encoded by the browser's canvas (`canvas-recompress.ts`). No new
dependency. The catalog marks this tool H ("try local first"); it runs locally only.

- **Photos only are re-encoded.** JPEG (DCTDecode) and 8-bit Flate or unfiltered images in gray or
  RGB (Device, Cal or ICC-based) are scaled to the level's longest side (light 2500 px, balanced
  1800 px, strong 1200 px) and saved as JPEG (quality 0.82 / 0.70 / 0.55). PNG predictors are
  undone by our own code. Colour values are kept as stored (no profile conversion) because the
  PDF keeps the image's own colour space; gray images become RGB, since canvas JPEGs always have
  three channels. Masks, images used as soft masks, CMYK, indexed, 1-bit and 16-bit images,
  images with a Decode array and images under 150 × 150 px are left alone.
- **Never worse.** An image is replaced only when the new one is at least 10% smaller. Sharp-edged
  graphics can grow when scaled (found with the 1600 × 1200 block-colour fixture: 192 KB became
  271 KB at 1200 px but 156 KB at full size), so if the scaled copy is not small enough the full
  size is tried. If the whole file is not smaller, the original is kept and the page says the PDF
  is already compact instead of offering a bigger file.
- **Lossless tidying:** streams stored without compression are deflated (XMP metadata stays
  uncompressed, as the PDF standard recommends), page thumbnails are dropped, objects nothing
  points to (old revisions, replaced images) are removed, and the file is written with object
  streams. Text, fonts, vector graphics, links, bookmarks and forms are not touched.
- Progress (images done of total) and a real cancel that stops the worker. Encrypted PDFs are
  refused like everywhere else.

## D-124 — Repair PDF from what survives (2026-12-25)

**Tool:** T021 `repair-pdf`. Engine `tools/pdf/repair/repair.ts` (pdf-lib) in its own worker. No
new dependency. The catalog marks this tool H ("try local first"); it runs locally only.

- **What it repairs.** pdf-lib reads the objects themselves instead of trusting the
  cross-reference table and finds stream ends by `endstream`, so a wrong `startxref`, broken
  offsets, a missing trailer (the catalog is found by its type) and wrong stream lengths are
  rebuilt. A file cut off inside an object (an interrupted download) is read again up to its last
  complete `endobj`. Unreadable objects are dropped; links to missing or unreadable objects are
  removed, so a page whose content was lost comes out blank instead of breaking the file. Pages
  with no valid size get US Letter.
- **Page list.** The page tree is walked in order and written again flat, with the inherited
  resources, sizes and rotation copied onto each page. If the tree is lost, every surviving page
  object is used in object-number order. Page objects whose parent still exists but that the tree
  no longer lists were deleted on purpose (pdf-lib and incremental saves leave them in the file),
  so they are not brought back.
- **Numbering bug found while testing.** After a cut, the next free object number can equal the
  number of a lost object that is still referenced; a new object with that number would silently
  take its place (the lost content stream of a page pointed at the new page tree). New objects are
  numbered above every number used or referenced anywhere.
- **Output.** Unused objects are removed and the copy is written with a classic cross-reference
  table. The result lists what was done; if nothing was wrong it says "No damage found" and still
  offers the rewritten copy. When anything was lost, a warning says pages may be blank. Files with
  no readable page (the `truncated.pdf` fixture) and encrypted files are refused with an
  explanation. It never invents content.
- The search unit test used `compress-pdf`, then `repair-pdf`, as its example of a planned tool;
  it now picks any catalog tool that is not released, so releasing tools no longer breaks it.

## D-125 — PDF password protection and unlocking with our own security handler (2026-12-25)

**Tools:** T024 `password-protect-pdf`, T025 `unlock-pdf-with-known-password`. Code in
`tools/pdf/crypt/`, run in one worker. No new dependency: pdf-lib cannot encrypt or decrypt, so the
PDF Standard security handler (ISO 32000-2, 7.6.4) is written here. AES and SHA-2 come from Web
Crypto; MD5 and RC4, which Web Crypto deliberately leaves out, are written out (`primitives.ts`)
and used only to open older files.

- **Protect = AES-256 only** (revision 6, PDF 2.0 / Acrobat X+), with a random file key and a
  random IV for every string and stream; RC4 and AES-128 are not offered. The file is written
  with a classic cross-reference table, so no object stream needs separate encryption. The ID is
  added if missing (required with encryption). Permissions follow Table 22 (print → bits 3 and 12,
  edit → 4, 6, 9 and 11, copy → 5; accessibility, bit 10, always granted). Restricting anything
  needs a separate permissions password; without restrictions it is random. The page says
  plainly that permissions are honoured by readers, not enforced by the cryptography, and that a
  forgotten password can't be recovered.
- **Unlock** reads revisions 2–6 (RC4 40–128, AES-128, AES-256; crypt filters, Identity streams,
  unencrypted metadata, the `sAlT` key for AES-128, signature `Contents` left alone). pdf-lib
  tries to unpack object streams while they are still encrypted and keeps them as unreadable
  objects, so object streams are found in the raw bytes, decrypted, and unpacked with pdf-lib's
  own object-stream parser; an object defined directly later in the file keeps that later
  definition. Web Crypto's AES-CBC insists on valid padding, so a crafted last block makes it
  decrypt without padding (needed for the revision 6 key unwrap and for writers that pad wrongly).
- **Permissions are respected (owner decision may relax this).** The permissions password always
  unlocks. The open password unlocks only when the file grants every permission; for a file that
  restricts printing, copying or editing, the tool asks for its permissions password instead of
  silently removing the author's restrictions. It never guesses or cracks passwords.
- **Passwords:** revisions 2–4 use Latin-1 (PDFDocEncoding) with UTF-8 as a fallback; 5–6 use
  NFKC-normalised UTF-8 (SASLprep). Passwords are never stored.
- **Verified independently:** files encrypted by macOS CoreGraphics (RC4 40-bit and restricted
  AES-128, new fixtures) unlock; our AES-256 output opens in PDF.js only with the password, and
  in macOS PDFKit with both passwords, which also honours our permissions. A hand-built AES-256
  file with an encrypted object stream and a cross-reference stream (as Acrobat writes) opens in
  PDF.js and unlocks. **Found:** macOS Preview/PDFKit accepts only ASCII passwords for AES-256
  (it even refuses to write `Şifre`), while PDF.js follows the standard; the page and FAQ warn when
  a password has letters like ş, ğ, ü or é.
- `PasswordField` moved to `components/tool-ui/` for these tools (the encrypted ZIP tools keep
  their own copy for now). Engine labels avoid English words that appear inside translated
  sentences ("Canvas API", "Web Crypto API").

## D-126 — Redact PDF by rasterising only the redacted pages (2026-12-25)

**Tool:** T023 `redact-pdf-securely`. Own code in `tools/pdf/redact/`, no new dependency.

- **What "secure" means here.** A black shape drawn over text leaves the text in the content
  stream, so it can still be selected, copied or extracted. Removing glyphs from content streams
  reliably needs a full content-stream rewriter (text, images, forms, clipping, Type 3 fonts), which
  is easy to get subtly wrong. Instead, every page that has at least one box is rendered by PDF.js
  at 150 or 300 DPI, the boxes are painted solid black on the canvas before encoding, and the page
  is replaced by that JPEG at the exact shown page size in points. Nothing under a box survives,
  whatever the page contained. Pages without boxes are copied unchanged with their text.
- **Secure by construction.** The output is a new document (`PDFDocument.create`) with only the
  pages copied in: bookmarks, named destinations, attachments, form fields, JavaScript, the Info
  dictionary and XMP metadata of the original are not carried over, because any of them can repeat
  the redacted text. The FAQ and the note before the button say so.
- **Nothing rides along with a kept page.** `copyPages` copies everything a page references, so a
  link on a kept page into a redacted page, or a resource dictionary shared by both, would have
  brought the redacted page's content into the file (caught by the automated security review and
  pinned by a unit test). Before copying: kept pages keep only an allowlist of entries (boxes,
  rotation, contents, resources, group); their resources are pruned to the names their own content
  mentions, recursively for forms, tiling patterns, soft-mask groups and Type 3 fonts (an unreadable
  content stream keeps only fonts, colour spaces and graphics states); annotations are dropped
  except links to web addresses, rebuilt from scratch; and the redacted source pages are emptied
  of contents and resources, so anything that still points at one carries nothing.
- **Search and mark.** `PdfJsDocument.textItems` returns each text piece with its box on the shown
  page (after /Rotate), from a quarter of the font size below the baseline to a full size above it.
  A match can span pieces and line breaks; whitespace in the query matches any whitespace. Case
  folding keeps every character one character long, with Turkish dotted and dotless i treated as
  the same letter. Where in a piece the match starts is taken from character widths measured with
  canvas `measureText` in the piece's generic family, scaled to the piece's real width, plus 12%
  of the font size padding per side. An equal share per character was tried first and left part
  of a letter uncovered in the visual check ("Kiraci: Ayse": narrow letters before the match), so
  it is only the fallback. Vertical text marks the whole piece.
- The search cannot see scanned pages or text inside pictures; the empty-result message and the
  FAQ point to drawing boxes by hand, and the result card asks to check every page before sharing.
- `PdfJsDocument.renderImage` gained an optional paint callback and returns the page size in points
  (`widthPt`, `heightPt`) as optional fields, so existing callers are unchanged.
- Independent check: the e2e reads the output with PDF.js (redacted pages have no text, others keep
  theirs, no title), and the visual check confirmed the names and the ID number appear nowhere in
  the file, raw or inflated.


## D-127 — First video tools: metadata, frames, GIF and audio, with no video library (2026-12-25)

**Tools:** T150 `inspect-video-metadata`, T146 `extract-video-frames`, T145 `video-to-gif`,
T144 `extract-audio-from-video`. Own code in `tools/video/`, no new dependency. FFmpeg.wasm stays
an owner decision; these four tools do not need it.

- **Reading headers ourselves.** `container.ts` reads ISO-BMFF (MP4, MOV, M4V, 3GP), Matroska/WebM
  and AVI from byte ranges of the file (`Blob.slice`), so a 20 GB file costs a few megabytes of
  reading. MP4 metadata comes from `mvhd`/`tkhd`/`mdhd`/`stsd`/`stts`/`stsz` and both QuickTime
  tag styles (`keys`/`ilst` and `©xyz` in `udta`); Matroska from `Info`, `Tracks` and `Tags`, using
  the SeekHead when tags sit after the clusters. When a live-recorded WebM has no duration, it is
  estimated from the last cluster and shown as "about". Codec names come from the codec
  configuration boxes (profile and level for H.264, HEVC, AV1, VP9).
- **"What this file reveals" first.** Location (ISO 6709), device make and model, software,
  creation date and title are shown above the technical tables, because they are what a person
  sharing a phone video most needs to know. Each track also says whether this browser can play
  its exact codec (`canPlayType` with the codec string we build from the file).
- **The browser decodes, we only draw.** Frames and GIF frames come from a `<video>` element
  seeked to each time and drawn onto a canvas (`capture.ts`). Whatever the browser can play works
  (WebM VP8/VP9/AV1 everywhere; H.264/HEVC where the system has the decoder); when it cannot
  decode, the error names the codec instead of failing silently. Rotation is applied by the
  browser.
- **Our GIF encoder.** `gif-encode.ts` builds one palette from a mosaic of up to 12 frames (the
  existing median-cut quantizer), maps pixels with an optional 4×4 Bayer dither, writes only the
  changed rectangle of each frame (disposal 1, transparent index for unchanged pixels) and
  LZW-codes it in a worker. Limits: 300 frames and 60 megapixels of frames in total, so a GIF
  cannot exhaust memory; the plan line says why before anything runs.
- **Frames.** Count, interval or exact times (typed, or "add the current moment" from the
  player); PNG, JPEG or WebP at the original size or 1280/640/320 px wide; at most 500 frames,
  downloaded one by one or as a stored ZIP (fflate, no recompression).
- **Audio.** Web Audio decodes the sound track at its own sample rate (capped at 192 kHz) and we
  write WAV (16/24-bit) or FLAC (16/24-bit, our encoder in `tools/audio/flac.ts`). No lossy re-encoding is
  offered, since there is no approved MP3/AAC encoder; the original codec is named on the page.
  The existing audio sample limit applies, checked before decoding when the header gives a
  duration.
- **File kinds.** `detectFileKind` now knows `mp4`, `mov`, `webm`, `mkv` and `avi`, excluding the
  HEIC/AVIF image brands and the audio-only M4A/M4B brands, so the home page drop suggests the
  video tools for videos and nothing changes for images.
- **Fixtures.** Synthetic clips recorded by Chromium's MediaRecorder and rewritten by macOS
  AVFoundation; the phone-style tags in `clip-tagged.mov` are invented
  (`scripts/generate-video-fixtures.mjs`, `scripts/video-fixture-tags.swift`). Browser tests use
  the WebM clip, which every Chromium build decodes, and check frame colours at known times.
- **Video category.** With these tools the Video category has a page; the site test now uses
  OCR & AI as the example of an empty category without a page.

## D-128 — Lossless video edits with our own MP4 and Matroska remuxer (2026-12-25)

**Tools:** T143 `mute-video`, T135 `trim-video`, T138 `rotate-video`, T126 `mov-to-mp4`, T131
`mp4-to-mov`. Own code in `tools/video/remux/`, no new dependency; FFmpeg.wasm stays an owner
decision.

- **Remux, never re-encode.** The demuxers read only indexes: every sample's offset, size, decode
  time, composition offset and keyframe flag (MP4/MOV `stbl` and fragmented `moof`/`trun`;
  Matroska blocks, including the unknown-size clusters MediaRecorder writes). The muxers write a
  new index and build the output Blob from byte ranges of the source file, so the picture and
  sound are copied unchanged, memory stays small for multi-gigabyte files and the work takes
  seconds. MP4 output puts the index first (plays while downloading); Matroska output gets a seek
  table, the real duration and Cues, which also makes live-recorded WebM files seekable.
- **Times stay right.** Each track's presentation times are kept through its edit list: B-frame
  composition offsets, leading empty edits and the edit end that hides AAC encoder padding. A cut
  moves every track by the same amount, and the MP4 edit list starts the sound exactly at the
  cut.
- **Cuts start on a keyframe.** Without re-encoding, a video can only start on a keyframe. The
  tool asks the engine where the cut really starts (the last keyframe at or before the chosen
  start) and says so before cutting; the end is exact to the frame (MP4 edit list) or to the
  block (Matroska).
- **Rotation is a flag.** MP4 and MOV carry a display matrix that browsers, phones, QuickTime and
  VLC apply; Rotate rewrites only that 36-byte matrix, as cameras write it (90° clockwise =
  `[0 1 −1 0]` with the height as offset). WebM, MKV and AVI have no flag players respect, so
  they are refused with that reason instead of being re-encoded.
- **MOV ↔ MP4.** Tracks whose codec MP4 cannot hold (ProRes video, PCM sound) are refused or left
  out, and the result names what was left out and why; QuickTime timecode and metadata tracks
  are dropped. AAC sound descriptions are rewritten between QuickTime's version 1 with `wave`
  (what QuickTime needs) and ISO's version 0.
- **Tags are a choice.** "Keep location, device and other tags" is on by default (an edit should
  not lose the date or place); unticked, moov-level `udta`/`meta`, Matroska title, date and tags,
  and the creation times are left out.
- **Checked independently.** Outputs were decoded frame by frame with macOS AVFoundation
  (durations, track lengths, rotation transforms) and played in Chromium (duration, seeking,
  colours at known times); the browser tests repeat the Chromium checks with WebM, which every
  Chromium build decodes.

## D-129 — MKV ↔ MP4 without re-encoding (2026-12-25)

**Tools:** T128 `mkv-to-mp4`, T133 `mp4-to-mkv`. Own code in `tools/video/remux/cross.ts` and
`codecs.ts`, on the D-128 remuxer; no new dependency. WebM → MP4 for VP8 recordings and AVI need
re-encoding and wait for a later engine.

- **Codec configuration is translated, frames are copied.** avcC, hvcC and av1C ↔ CodecPrivate;
  VP9's vpcC from the first keyframe header (profile, bit depth, chroma, range); the AAC
  AudioSpecificConfig ↔ esds; OpusHead ↔ dOps, with the pre-skip as Matroska's CodecDelay; FLAC
  STREAMINFO ↔ dfLa; AC-3 dac3 and E-AC-3 dec3 built from the first frame; ALAC; MP3. Other tracks
  (VP8, Vorbis, DTS, subtitles; PCM, MP4 text, timecode) are left out and the result lists them
  with readable codec names; a file whose video cannot move is refused, naming its format.
- **Chrome's H.264 recordings.** Chrome writes H.264 into WebM and MKV with start codes and the
  parameter sets inside the stream, and no CodecPrivate. MP4 needs length-prefixed NAL units, so
  the frames are scanned once and each NAL unit is written as a 4-byte length plus a slice of the
  source (still no copy of the file in memory), with an avcC built from the stream's SPS/PPS:
  `avc1` when they never change, `avc3` (kept in the stream too) when they do.
- **Timing.** Matroska → MP4: decode times are the presentation times in order, B-frames get
  composition offsets, and edit lists keep start delays (and hide the Opus pre-skip). Video snaps
  to its frame grid when the stream has one (so 29.97 fps comes out as exact 1001-based times)
  and audio to its fixed frame size when the millisecond timestamps agree with it. MP4 → Matroska:
  presentation times in milliseconds. Matroska has no edit lists, so the file starts at the last
  video keyframe at or before the edit start, and sound frames an edit hides completely (encoder
  priming or padding) are left out. Each track's last frame is written as a BlockGroup with its
  duration, and every cluster that starts on a keyframe gets a cue.
- **Rotation and tags.** MKV has no rotation setting players follow: the result warns that a
  turned phone video will play unturned. The only tag that has a counterpart on both sides is the
  recording date (mvhd creation time ↔ DateUTC); it is kept unless unticked, and the option says
  exactly that.
- **Checked independently.** AVFoundation decoded every frame of the MP4 outputs, including
  Chrome's H.264 MKV recording with Opus, and MP4 → MKV → MP4 round trips gave back the same
  frames, presentation times and keyframes. Chromium played every output, VP9 in MP4 included,
  to its full length, seekable, with the right colours. One player observation: when seeking,
  Chromium shows B-frame H.264 in Matroska one frame behind, although the block times equal the
  source's presentation times exactly and convert back to the source's timing.

## D-130 — Re-encoding video in the browser with WebCodecs (2026-12-25)

Compress video (T134), Resize video (T140), Flip video (T139), WebM to MP4 (T129) and MP4 to WebM
(T130) decode and encode the picture again. They use the browser's built-in WebCodecs
(`VideoDecoder`, `VideoEncoder`, `AudioDecoder`, `AudioEncoder`) in a worker and write the result
with the project's own MP4 and Matroska writers. No new dependency: FFmpeg.wasm (still waiting
for approval) is not needed for these five tools.

- **Shared track model.** The MKV ↔ MP4 code (D-129) now reads both containers into one track
  model (`tools/video/remux/tracks.ts`) with `writeMp4` and `writeMkv`; Matroska muxing moved to
  `mkv-write.ts`. The refactor was checked byte for byte: 35 outputs (every fixture, with and
  without tags, and round trips) are identical to the previous code's.
- **Encoders.** Each target tries its formats in order and asks `isConfigSupported` first:
  MP4 and MKV try H.264 (High, then Main, then Constrained Baseline, at the level the picture
  size and frame rate need) and then VP9; WebM tries VP9 and then VP8. Bitrates come from bits
  per pixel (small 0.05, balanced 0.08, high 0.12; VP9 needs 75 % of H.264's, VP8 125 %) and
  never exceed 50 / 70 / 90 % of the source's own rate, so a compressed copy is smaller. Flip
  and resize keep the source's bits per pixel (0.06–0.25). A keyframe every 2 seconds.
- **Copying instead of encoding.** Video is copied unchanged when nothing about the picture
  changes and the target can hold it: WebM to MP4 copies H.264 from MKV, and VP9 or AV1 when no
  H.264 encoder exists; MP4 to WebM copies VP9, VP8 and AV1. Sound is copied when the target can
  hold it. Otherwise it is encoded as AAC (MP4 and MKV, where the browser can encode AAC) or
  Opus (WebM, and the fallback). It is downmixed to stereo (5.1 at −3 dB). Tracks the browser
  can't decode or the target can't hold are left out and listed.
- **Colours.** Chromium's VP8 and VP9 decoders ignore the WebM `Colour` element and the VP9
  range, and report limited range. MediaRecorder's full-range WebM then came out too saturated
  (219,0,5 instead of 208,16,18). The colour description is now read from Matroska `Colour`, MP4
  `colr` (nclx and nclc) and `vpcC`, and passed to the decoder as `colorSpace`. The result
  measures 207,15,17.
- **Timing.** Presentation times carry over frame by frame. The last frame keeps its length
  (from the stated duration or the track end; 2.146 s like the source, not 2.077 s). Chromium's
  Opus decoder drops the pre-skip itself, so Opus packets are fed at their Matroska block times.
  The AAC decoder does not drop encoder priming, so the priming is hidden by the MP4 edit list.
  The AAC encoder's own priming is measured once per session with a tone burst and snapped to
  0, 1024, 2048 or 2112 samples (2112 on macOS). The encoder's padding at the end is cut by
  setting the track end to the input's end: 2.994 s for a 2.993 s source instead of 28 ms more.
  Measured with sources that turn blue and start a 1 kHz tone at exactly 1.000 s: sound and
  picture stay within 0.4 ms in eight transcodes (MP4 ↔ WebM, compress with copied AAC and
  copied Opus, WebM to MKV, flip). AVFoundation decoded every MP4 output to the end.
- **Geometry.** One canvas transform does rotation, crop, scaling and flips. A phone video's
  rotation flag is drawn into the picture (the result says so), so it stands upright in players
  that ignore the flag. Sizes are rounded to even numbers. Frames that need no change go to the
  encoder directly.
- **Limits.** Drawing through a canvas makes 8-bit SDR pictures: HDR and 10-bit sources lose
  that. The new file is kept in memory until it is downloaded, so the input limit is 4 GB
  instead of 8 GB. Stopping aborts the worker and saves nothing.
- **Tests.** The e2e tests run in every Chromium build: VP8, VP9 and Opus are played and their
  colours checked at set times; flip compares 15 pixels against the source's mirrored
  positions; H.264 and AAC are checked by reading the files, and the MP4 to WebM test accepts
  the "can't decode H.264" message on builds without an H.264 decoder (Linux CI).

## D-131 — Crop video and change video aspect ratio (2026-12-25)

Crop video (T137) and Change video aspect ratio (T149) use the WebCodecs engine of D-130.

- **One crop frame for images and video.** The draggable frame of Crop image (corners, arrow
  keys, aspect presets, exact pixels) moved out of `ImageTool.tsx` into
  `tools/image/shared/CropFrame.tsx`, unchanged; Crop video lays it over a `<video>` element
  instead of an `<img>`. The crop image tests pass unchanged.
- **Coordinates.** The frame works on the picture as players show it: pixel aspect applied and
  a phone's rotation setting followed, which is what the browser draws and what the engine's
  crop means (D-130). A slider picks the moment shown, so a moving subject can be checked.
  Odd sizes are rounded to even numbers; the page shows the result's size before running.
  Running is disabled while the frame still covers the whole picture.
- **Aspect ratio.** 16:9, 9:16, 1:1, 4:5 and 4:3. "Add black bars" keeps the shorter side and
  fits the whole picture inside, centred (1920 × 1080 becomes 1080 × 1920 for 9:16 and
  1080 × 1080 for 1:1); "Crop the edges" takes the largest centred region of that shape and
  never scales up (608 × 1080 for 9:16 from 1920 × 1080). Choosing the shape the video already
  has is refused with a message.
- **Black bars in the engine.** `geometry()` takes an output size to fit into and returns where
  the picture lands; the canvas paints the bars black on every frame before drawing.

## D-132 — Change video speed and change video frame rate (2026-12-25)

Change video speed (T142) and Change video frame rate (T141) use the WebCodecs engine of D-130.

- **Speed.** 0.25× to 4×. Every presentation time is divided by the speed. Faster videos keep
  the source's frame rate by leaving frames out (2× of 25 fps stays 25 fps, not 50); slower
  ones show each frame longer and invent none in between.
- **Sound at its pitch.** An own WSOLA time stretcher (`tools/video/transcode/stretch.ts`,
  waveform-similarity overlap-add): 40 ms Hann frames every 20 ms, each read from where the speed
  puts it and shifted by up to ±10 ms to where the waveform best continues the previous frame
  (a coarse search on every 8th sample, then a fine one). It streams, so long videos don't need
  their whole sound in memory, and gives exactly round(length / speed) samples. Tested on tones:
  440 Hz and 1 kHz stay within 3 Hz at every speed and the loudness stays; 60 s of stereo takes
  about 0.4 s. The stretched sound is encoded again (AAC for MP4 and MKV where the browser has
  it, else Opus). "Keep the sound" can be unticked for a silent video. Measured on the sync
  sources (D-130): at 2× the tone starts at 0.510 s and the picture turns blue at 0.52 s (0.500 s
  expected; the 25 fps grid has no frame at 0.50 s); at 0.5× at 1.980 s and 2.000 s. The sound
  is off by at most 20 ms, well inside what viewers notice.
- **Frame rate.** 60, 50, 30, 25, 24 or 15 fps, constant: output slot k at k / rate shows the
  latest source frame up to half a slot after it, so frames are dropped evenly or repeated. The
  last slot stops where the source ends. Slot lengths are written exact (1/rate), so Matroska
  gets a `DefaultDuration` and MP4 a constant sample delta (timescale 90000). Higher rates than
  the source's are offered with a note that motion doesn't get smoother. Sound is copied.
- **Matroska writer.** A constant `DefaultDuration` is now also written when only the last frame
  is shorter (it carries its own BlockDuration), as with a constant-rate track cut at the end.
- AVFoundation decoded every MP4 output to the end: 180 frames in 3 s at 60 fps, 75 frames in
  6 s at 0.5×, 38 frames in 1.5 s at 2×.

## D-133 — Add watermark to video and add subtitles to video (2026-12-25)

Add video watermark (T148) and Add subtitles to video (T147) draw over every frame before the
WebCodecs encoder of D-130 sees it. The result keeps its kind (MP4 and MOV become H.264 MP4, WebM
stays VP9 WebM, MKV stays MKV), and the sound is copied unchanged.

- **One drawing code for preview and output.** `tools/video/transcode/paint.ts` draws on a 2D
  canvas in the page (the preview: the video's frame at its output size) and on the worker's
  `OffscreenCanvas` (every encoded frame), so the preview is exactly what comes out.
- **Watermark.** Text (up to 120 characters, white or black with a soft contrasting shadow) or a
  PNG, JPEG or WebP image; small, medium or large (text 4, 6 or 9 % of the picture's height,
  images 12, 20 or 30 % of its width, so the mark looks the same at any resolution); opacity
  10–100 %; nine positions, 4 % of the shorter side from the edges. The image is decoded once with
  `createImageBitmap`; one that can't be decoded is refused with a message before anything runs.
- **Subtitles, burned in.** An own reader for SubRip (.srt) and WebVTT (.vtt): byte-order marks,
  CRLF, comma or dot milliseconds, hour-less WebVTT times, cue identifiers, cue settings and NOTE
  blocks; styling tags (`<i>`, `<font>`, `<c.x>`, voice tags) and SSA overrides (`{\an8}`) are
  dropped and HTML entities decoded. Cues with no text or an end before their start are left out.
  Each line shows while the source time is in [start, end); overlapping cues stack. Text is white
  with a black outline, 4.5, 6 or 7.5 % of the picture's height, wrapped at 90 % of its width,
  6 % from the bottom or top. A file with no cues gets a message instead of a silent no-op.
  Subtitles stay in the picture; a separate subtitle track (soft subtitles) is not written.
- **Fonts.** The system's sans-serif font, as everywhere else on the site; no font is shipped, so
  scripts the device has no font for can't be drawn. Every current desktop and phone system covers
  Latin, Cyrillic and Turkish.
- Tests: the e2e reads back pixels of the encoded video, so the logo's colour is checked in the
  chosen corner, text in the top band, and a subtitle in the bottom band only during its time.

## D-134 — Merge videos (2026-12-25)

Merge videos (T136) joins 2 to 20 MP4, MOV, WebM or MKV clips (4 GB together) in the order the
list shows. The result is WebM when every clip is WebM, MKV when every clip is MKV or WebM, and
MP4 otherwise.

- **Joined without encoding again** when the clips are set up the same: the target holds the
  codec, the codec setup is byte-identical (the MP4 sample entry, or Matroska codec ID and private
  data), and size, pixel aspect and rotation match, and no clip hides frames with an edit. The
  files are joined as one `Blob` (no copy in memory) and only frame times and byte ranges move.
  A clip's picture lasts to its edit's end, else its last frame's end (as everywhere in D-130).
  MP4 keeps a shared rotation (the MP4 writer now takes a rotation for the picture's track
  matrix), so portrait phone clips stay lossless.
- **Copied sound at the joins.** Matroska keeps every frame's time, so frames stay where they
  belong and only what would overlap the clip before is dropped. MP4 stores sound as a run of
  samples, each lasting until the next, so a gap there stretches a sample and players disagree on
  it. The MP4 sound is therefore laid out with no gap: each later clip starts with the frame that
  lands nearest where its picture starts. The offset stays under a frame (21 ms at 48 kHz AAC) at
  every join and doesn't add up. When no frame lands that close (a clip's sound ends noticeably
  before its picture), the sound alone is encoded again while the picture stays copied. Measured:
  two copied AAC clips put the second tone 8 ms late; copied Opus in WebM is exact.
- **Encoded again otherwise** (WebCodecs, D-130): the output takes the first clip's displayed size,
  and other shapes are fitted inside with black bars (the D-131 padding), never stretched or cut.
  The frame rate is the highest of the clips, and the bitrate is the highest per-pixel rate of the
  clips. The video encoder now takes a list of parts, each with its own decoder, geometry and
  start on one timeline.
- **One sound stream.** When the sound is encoded again, each clip's sound starts where its
  picture starts. Gaps are filled with silence, overlaps are cut, and the stream is filled to the
  end. Clips without sound get silence, so later clips stay in step. Clips are mixed to stereo
  (mono doubled, 5.1 folded down as before) and resampled to the first clip's rate. The
  resampler is our own (`tools/video/transcode/resample.ts`): windowed sinc, 32 taps, Blackman
  window, 512 phases with linear interpolation, with the cut-off lowered when the rate goes down.
  Tested: tones keep their pitch within 2 Hz and their loudness, a 12 kHz tone is removed when
  going down to 16 kHz (no folding back), lengths are exact, results don't depend on block sizes,
  and 60 s of stereo takes 0.5 s.
- Sync measured on generated clips (red then blue at 1 s, tone from 1 s), with the tone and the
  blue frame landing at each clip's start + 1 s:
  - copied AAC MP4: 1.000 / 4.008;
  - copied Opus WebM: 1.000 / 4.000;
  - resampled 48 and 44.1 kHz with mono plus stereo: 1.000 / 4.000;
  - a silent middle clip: 1.000 / 7.000;
  - a silent first clip: 4.000;
  - Opus plus AAC to MKV: 1.001 / 4.001.

  AVFoundation decoded every merged MP4 to the end, and the A/V sync harness for single-file
  re-encoding gives the same figures as before the encoder changes.

## D-135 — Compress audio and MP3 to OGG (2026-12-26)

- **Compress audio** (T160) takes MP3, WAV, OGG or FLAC and encodes it again with the browser's
  own WebCodecs encoders: Opus in an Ogg file, or AAC in an M4A file when the browser reports it
  can encode AAC (checked with `AudioEncoder.isConfigSupported`; Chromium on macOS can, Linux
  Chromium cannot, and there only Opus is offered).
  Three presets per codec instead of a bitrate field: small (speech), balanced and high, with
  half the bitrate when the sound is mono. "Make it mono" mixes the channels down first.
  **MP3 to OGG** (T158) always writes Opus, at 96, 128 (default), 160 or 192 kbps.
- Opus rather than Vorbis: no browser has a Vorbis encoder, while every current one encodes
  Opus, and Opus sounds better at the same size. The Ogg file is written by our own code
  (`tools/audio/ogg-opus.ts`, RFC 3533 pages and RFC 7845 headers): CRC-32 with polynomial
  0x04C11DB7, one packet per page run up to about 4 KB, packet lengths from each TOC byte, and
  the encoder's pre-skip in OpusHead. Granule positions count from 0 with the pre-skip included;
  the last page ends at pre-skip + the sound's length, so players cut off the silence fed after
  the end to push the encoder's look-ahead out.
- Opus is always encoded at 48 kHz: other rates go through the windowed-sinc `Resampler` made
  for Merge videos, and OpusHead keeps the original rate as information. AAC uses 44.1 or 48 kHz.
  Its priming (the silence AAC encoders add in front) is measured once per configuration by the
  code now shared with the video tools (`tools/video/transcode/priming.ts`) and written as an
  edit list, so the M4A starts on time.
- The page estimates the size from the bitrate and length (about 1% container overhead) and
  after encoding shows the real sizes; when the new file is not smaller it says so and suggests
  a lower setting instead of claiming a saving. Tags are not carried over: the FAQ says so.
- Checked on generated tones (silence for 1 s, then a tone): Opus at 44.1, 48 and 22.05 kHz and
  AAC at 44.1 and 32 kHz all decode to exactly the source length (3.000 s), with the tone starting
  at 1.000 s and at its pitch. A 3 s stereo WAV of 517 KB becomes 36.6 KB at the balanced setting.

## D-136 — MOBI to EPUB (2026-12-26)

- **MOBI to EPUB** (T194) reads Mobipocket books with our own code (`tools/office/mobi.ts`) and
  writes EPUB 3 with an EPUB 2 NCX. The new `tools/office/epub-package.ts` does the packaging;
  FB2 to EPUB keeps its own writer for now.
- What it reads:
  - PalmDB records, with text stored, PalmDOC-compressed or HUFF/CDIC-compressed (phrases that
    are themselves coded included);
  - the trailing entries KindleGen adds to text records (indexing data and the tail of a character
    split between records);
  - EXTH metadata: title (503), authors (100), publisher, description, ISBN, date, subjects,
    language (524, else the header's Windows locale) and the cover (201);
  - plain PalmDOC text (`TEXtREAd`).
- How the markup becomes XHTML:
  - Every `filepos` a link points to gets an anchor at that byte offset before the text is decoded,
    so links land in the right chapter. An offset inside a tag moves before it; one inside a UTF-8
    character moves to its start.
  - `<mbp:pagebreak>` splits chapters. Anchors just before a break move to the page after it.
    Empty pages join the next one, so their anchors survive.
  - The guide's `toc` reference names the book's own contents page; its links become the EPUB
    contents. Without one, chapter headings (or a short first line) do.
  - Unclosed `<p>` tags are closed where a block starts, as HTML parsers do, so old Mobipocket
    files don't nest every paragraph (and can't run out of stack).
  - A whitelist keeps structure and inline formatting. MOBI's presentational attributes become CSS:
    `align`, `width`/`height` on paragraphs (indent, space above), and `font size` and `color`.
  - `recindex` images that are JPEG, PNG or GIF are kept; other records are not images.
- Not read, and said so:
  - DRM-protected books (encryption type ≠ 0) are refused with a message. Nothing tries to remove
    the protection.
  - KF8-only books (AZW3, header version 8 without a MOBI part) are refused with their own message.
    Combined MOBI/KF8 files, as KindleGen writes them, are read from their MOBI 6 part, and the page
    says so. Reading KF8's skeleton/fragment layout is a possible later step.
- Tests write their own MOBI files (`tests/helpers/mobi-fixtures.ts`): a PalmDOC compressor, and a
  HUFF/CDIC coder with 8-bit codes. Both unit and e2e tests build books with Turkish text crossing
  record boundaries, a contents page, links, an image, a cover and EXTH metadata, then read the
  EPUB back. The unit tests open it with our EPUB reader.

## D-137 — QR code reader (2026-12-26)

- **QR code reader** (T327) reads QR codes from images with our own decoder
  (`tools/qr/qr-decode.ts`, following ISO/IEC 18004). No dependency was added; qrcode-generator
  stays the generator only, and the tests use it to make codes to read.
- How a picture is read:
  - Luminance, with transparent pixels on white. A local threshold (8×8 blocks, each judged against
    the 5×5 blocks around it) handles uneven light; one global (Otsu) threshold is the fallback.
    Each is also tried inverted, for light-on-dark codes.
  - Finder patterns are found from 1:1:3:1:1 runs, checked across, down and diagonally. Triples are
    ranked by how square and even they are; the corner opposite the longest side is the top left.
  - The size comes from the finder distance and module size, with ±4 and ±8 tried, and from the
    version information for version 7 and up. Several alignment-pattern candidates near the
    expected place are tried, because perspective moves it.
  - The grid is sampled through a perspective transform (four points). Each grid is also read
    transposed, which is how mirrored codes are read.
  - Format and version words are matched to the nearest valid word (up to 3 wrong bits). Data
    codewords are de-interleaved and corrected with Reed–Solomon (Berlekamp–Massey, Chien search,
    Forney); a block with more errors than it can fix makes the read fail rather than guess.
  - Segments: numeric, alphanumeric, byte (UTF-8, or Latin-1 when not valid UTF-8, or the ECI's
    character set), kanji (Shift JIS) and ECI; structured append is reported; FNC1 is accepted.
  - Pictures over 4 megapixels are first read at a smaller size, then at full size.
- `tools/qr/qr-content.ts` says what the text is, from the same formats the generators write:
  links (only `http`/`https` become links; the address is shown first and opens in a new tab with
  `noopener noreferrer nofollow`), Wi-Fi, `mailto:` and MATMSG, `tel:`, `SMSTO:` and `sms:`,
  `geo:`, vCard and MECARD (saved as .vcf), and VEVENT or VCALENDAR (saved as .ics). Anything else
  is plain text.
- Images come from the drop area or the file picker, or are pasted anywhere on the page (except
  into a text field). There is no camera: the Permissions-Policy blocks it (`camera=()`).
- Not read: Micro QR, rMQR and other barcodes. A 1D barcode reader is a separate backlog item.
- Unit tests read every version (1–40) at every level filled to capacity, mixed segments, hand-made
  kanji, ECI and structured-append bit streams, and damaged symbols. They also read pictures that
  are turned, tilted in true perspective, noisy, unevenly lit, low-contrast, inverted and mirrored,
  drawn by `tests/helpers/qr-images.ts`, which the e2e tests also use to write PNGs.

## D-138 — Barcode reader (2026-12-26)

- **Barcode reader** (T337) reads linear barcodes from images with our own decoder
  (`tools/qr/barcode-decode.ts`): EAN-13, UPC-A, EAN-8 and UPC-E (ISO/IEC 15420), Code 128 and
  GS1-128 (ISO/IEC 15417), Code 39 (ISO/IEC 16388), Interleaved 2 of 5 and ITF-14 (ISO/IEC 16390)
  and Codabar. No dependency was added. The Code 128 table and GS1 check digit are shared with the
  barcode generators.
- How a picture is scanned:
  - Edge directions (Sobel at full resolution, on a grid of about 640 points across) are counted
    for the whole picture and for each of 3×3 tiles. Where one direction holds at least 30% of a
    region's edge strength, as bars give, lines are scanned across that region at exactly that
    angle. Fine bars would vanish in a shrunk picture, so the picture isn't shrunk.
  - Then lines cross the whole picture at 0°, 90°, 45° and 135°, and at four angles in between
    while nothing has been found.
  - Each line's brightness is sampled bilinearly and compared with the middle of its local range
    (flat stretches count as light). Crossings are found to a fraction of a pixel, which gives bar
    and space widths.
- How a line is decoded: every decoder is tried at every bar, in both directions.
  - EAN/UPC digits are matched by their four widths, scaled per digit, and each digit must be about
    seven modules wide. Guards, quiet zones (3 modules for EAN-13/UPC-A, 5 for EAN-8 and UPC-E),
    the parity pattern and the check digit must all hold. EAN-13 starting with 0 is reported as
    UPC-A. UPC-E carries its check digit in its parity and is checked through the UPC-A it stands
    for.
  - Code 128 symbols are matched by their six widths; each must be about as wide as the one before
    it. The stop pattern, quiet zones and the mod-103 check must hold. Sets A, B and C, shifts,
    FNC4 and FNC1 are decoded; a leading FNC1 marks GS1-128, and later ones become U+001D.
  - Code 39, ITF and Codabar classify narrow and wide elements by the widest few in each
    character, and need a clear ratio between them, start and stop patterns and quiet zones.
    Codabar's start and stop letters are not part of the text. Code 39 is read as is (no Full
    ASCII, no optional check character), since either would change what some labels mean.
  - Every read must come from two scan lines. A check digit catches most misreads, but across
    thousands of tries on noisy lines one can slip through, and real symbols are crossed by many
    lines.
- Not read: EAN/UPC add-ons (2 and 5 digits), GS1 DataBar, PDF417, Data Matrix and other 2D codes.
  QR codes have their own reader, which the page links to when nothing is found.
- `tools/qr/scan-image.ts` now holds the picture decoding and paste handling both readers share.
- Unit tests read every symbology from exact widths and from pictures that are turned, tilted in
  perspective, blurred, noisy, dim, unevenly lit, mirrored and small; two codes in one picture; a
  small turned label in a corner of a 2400×1600 photo (within a time limit); and nothing from noise,
  flat pictures or a QR code. Test symbols for EAN-8, UPC-E, Code 39, ITF and Codabar are written
  from the symbology tables in `tests/helpers/linear-symbols.ts`, apart from the reader.

## D-139 — TIFF to PNG (2026-12-26)

- **TIFF to PNG** (T064) converts every page of a TIFF with our own reader (`tools/image/tiff.ts`)
  and PNG writer (`tools/image/png-write.ts`), in a worker. No dependency was added: Deflate uses
  fflate, already in the project, and JPEG-compressed strips and tiles are decoded by the browser.
  Browsers other than Safari can't open TIFF at all, so the canvas route other converters take
  isn't available.
- Read: classic TIFF and BigTIFF, either byte order; every page (preview copies marked as
  reduced-resolution are listed and skipped); strips or tiles; chunky or planar samples; 1, 2, 4,
  8, 16 and 32-bit integer and 32-bit float samples; no compression, PackBits, LZW (with the early
  code-width change TIFF uses), Deflate, CCITT modified Huffman, Group 3 (1-D and 2-D, with or
  without byte-aligned end-of-line codes) and Group 4, and JPEG (shared tables joined to each
  strip); the horizontal predictor; FillOrder 2; white-is-zero and black-is-zero grey, palette,
  RGB, CMYK and un-subsampled YCbCr; associated and unassociated alpha; Orientation 1–8.
- Not read, with the compression named on the page: old-style JPEG (6), JPEG 2000, JBIG, LZMA,
  Zstandard, WebP, LERC, SGILog and others; subsampled YCbCr without JPEG; floating-point
  predictor. A damaged page after the first keeps the rows read so far; a page that can't be
  read is reported and the others are still converted.
- The PNG is written by our own writer rather than a canvas, which stores colours premultiplied
  and would change half-transparent pixels. It picks the smallest colour type that keeps every
  pixel exactly (1-bit for fax pages, 8-bit grey, grey with alpha, RGB, RGBA), filters each row
  adaptively, and records the TIFF's resolution in pHYs. Samples deeper than 8 bits become 8 bits.
- Limits: one file up to 500 MB; pages up to 100 megapixels, the limit of the other image tools.
  Samples are held as 16-bit values, half the memory of floats.
- Test files are written by libtiff's `tiffcp` (and one by Apple's `sips`), not by our code, from
  small pictures whose pixels are known by formula (`scripts/generate-tiff-fixtures.mjs`); the
  unit tests compare every pixel, and the browser tests check the downloaded PNGs.

## D-140 — Extract 7Z (2026-12-26)

- **Extract 7Z** (T109) opens 7z archives with our own reader (`tools/archive/sevenzip.ts`), LZMA
  and LZMA2 decoders (`tools/archive/lzma.ts`) and filter decoders (`tools/archive/branch-filters.ts`),
  in a worker. No dependency was added: Deflate and the ZIP download use fflate, already in the
  project, and AES and SHA-256 come from Web Crypto.
- Read: the signature header and its CRC; plain and encoded headers (compressed, and encrypted
  with `-mhe`); folders of chained coders with bind pairs, followed from the packed streams to the
  folder's output; solid blocks split into files; names, modification times, empty files and
  folders, anti-items (listed, never extracted). Coders: Copy, LZMA, LZMA2, Deflate, BCJ (x86),
  BCJ2, ARM, ARMT, ARM64, PPC, SPARC, Delta and 7zAES.
- 7zAES: the key is SHA-256 over 2^n rounds of salt, the UTF-16LE password and a counter; the whole
  input of that hash is built once and handed to Web Crypto (about 25 MB for a 20-character
  password at 7-Zip's default 2^19 rounds; longer passwords cost more, up to a 512 MB limit).
  Web Crypto's AES-CBC insists on PKCS#7 padding, which 7z doesn't use: one block that decrypts to
  valid padding is computed with the same key and appended. A wrong password shows up as a
  decoding error or a CRC mismatch, reported as "wrong password, or the archive is damaged".
- Not read, with the method named on the file's row: PPMd, BZip2, Deflate64, IA64, RISC-V, filters
  with a start offset, and multi-volume archives (an archive cut short says it is incomplete).
- Every file is checked against its CRC. One decoded block stays cached in the worker, and "Save
  all" and the ZIP go through files block by block, so a solid block is decoded once. A block may
  unpack to at most 2 GB; the archive is read into memory, up to 1 GB.
- Besides single downloads and "Save all to a folder" (Chrome, Edge), everything can be downloaded
  as one ZIP, so browsers without folder saving get all files in one step.
- Test archives are written by 7-Zip 26.01 from synthetic files (`scripts/generate-7z-fixtures.mjs`);
  unit tests compare every extracted byte for each method and filter, and check passwords, damaged
  and truncated files and the methods that aren't read.

## D-141 — Create 7Z (2026-12-26)

- **Create 7Z** (T111) packs files and folders into 7z archives with our own LZMA encoder
  (`tools/archive/lzma-encoder.ts`) and 7z writer (`tools/archive/sevenzip-writer.ts`), in a
  worker. No dependency was added; AES and SHA-256 come from Web Crypto.
- The encoder writes standard LZMA (lc=3, lp=0, pb=2) with a range coder, hash chains over 3-byte
  prefixes, the four repeat distances and one step of lazy matching. It doesn't do 7-Zip's
  price-based optimal parsing, so archives come out larger than 7-Zip's: about 20% on source code
  at the normal level (1.69 MB against 1.41 MB for 458 project files). The FAQ says so. Speed is
  about 5 MB/s for text at the normal level in a browser engine; levels Fast, Normal and Maximum
  trade speed for size, and None stores.
- Solid blocks hold up to 64 MB of input; one file larger than that is one block. Blocks that don't
  shrink are stored (Copy). Dictionaries are the block size rounded up, at most 4, 16 or 32 MB by
  level, which keeps the encoder's memory and the extractor's in check. Input is limited to 500 MB.
- With a password, every block and optionally the file list are encrypted with 7zAES: AES-256-CBC,
  key from 2^19 SHA-256 rounds as 7-Zip does, a random IV per block. Web Crypto's CBC always adds
  padding, which 7z doesn't use: data is zero-filled to whole blocks and encrypted in chained
  pieces with each piece's padding block dropped.
- The header is LZMA-compressed like 7-Zip's (stored plain when tiny); files keep their folder
  structure, modification times and the directory attribute. Duplicate paths are refused.
- Unit tests read every archive back with our reader and, where 7-Zip is installed (`7zz` or `7z`),
  run `7zz t` and `7zz x` on solid, per-file, stored and encrypted archives and compare every byte
  and date; the check is skipped where 7-Zip isn't installed. A 458-file archive was also tested
  with 7-Zip 26.01 by hand: no errors, and a wrong password is refused.

## D-142 — Study schedule maker and reading progress tracker (2026-12-26)

- **Study schedule maker** (T429) and **Reading progress tracker** (T440) join the printable
  planners (`tools/student/PlannerTools.tsx`), with their planning in `tools/student/schedule.ts`.
- Study schedule: each weekday's study time is cut into sessions of the chosen length (a shorter
  last one if at least 15 minutes). Each session goes to the subject with the least time to spare:
  the minutes it still needs divided by the study minutes left up to the day before its exam; the
  previous subject of the same day counts 30% less, so subjects take turns when urgency is close.
  Nothing is planned on or after an exam day. An optional review session opens the day before each
  exam. Whatever doesn't fit is reported per subject rather than squeezed in. Plans run up to a
  year.
- Sessions get clock times from a start time plus breaks. The calendar file has one event per
  session with floating local times (no time zone), so a session at 17:00 stays at 17:00 wherever
  the calendar is opened.
- Reading plan: the remaining pages are shared evenly over the chosen weekdays up to the finish
  date (rounded so the last day ends on the last page; days that would get no page are left out),
  or read at a fixed pace until the end. Plans over 1,000 reading days are refused.
- Nothing is stored (ARCHITECTURE.md keeps only tool slugs in localStorage): the plan lives in the
  page until it is printed, saved as PDF or downloaded.

## D-143 — JavaScript formatter and minifier (2026-12-26)

- **JavaScript formatter** (T239) and **JavaScript minifier** (T243) use our own tokenizer
  (`tools/dev/js.ts`); no dependency was added. "/" is read as a regular expression or division
  from the token before it, including ")" closing an if/while/for/with head; template literals
  with nested `${}` are followed with a brace stack; numbers, private names (#x), hashbangs and all
  punctuators are recognised. Unclosed comments, strings, templates and regular expressions are
  reported with their line.
- The minifier only removes comments and whitespace: it doesn't rename, reorder or rewrite. A space
  is kept where two tokens would otherwise merge (a + +b, 1 .x, a / /re/, keyword and name, regex
  flags). A line break is kept wherever automatic semicolon insertion could depend on it: when the
  token before could end a statement and the token after could start one. That keeps return/throw/
  break/continue lines, postfix ++/--, lines starting with ( [ ` + - and code without semicolons
  working. /*! licence */, @license and @preserve comments can be kept. Bundler minifiers that
  rename variables get smaller results; ours aims at never changing behaviour.
- The formatter re-indents the same tokens: blocks and object literals open on new lines, `case`
  bodies are indented, `else`/`catch`/`finally` stay after "}", bodies of if/for/while without braces
  get one more indent, operators and commas are spaced, and line breaks the program relies on start
  new lines. Formatting its own output changes nothing.
- Tests minify and format React, ReactDOM (development builds), Scheduler and fflate from
  node_modules: the token sequence must stay identical, the code must still load with the same
  exports, and formatting must be stable. ASI cases are run before and after minifying and their
  results compared. TypeScript and JSX are out of scope and said so in the FAQ.

## D-144 — User agent parser with own rules (2026-12-26)

- **User agent parser** (T415) uses our own rule list (`tools/web/user-agent.ts`) instead of a
  parser library, so no dependency approval is needed. Browsers are matched most specific first
  (Edge, Opera, Vivaldi, Yandex, Samsung Internet, in-app browsers, then Firefox, Chrome, Safari),
  WebView is told from Chrome by "; wv", the engine follows from the browser and platform (every iOS
  browser is WebKit; Blink from Chrome 28), and Android device models are read from the platform
  part with common vendor prefixes. Bots cover search engines, AI crawlers, link previews, SEO
  crawlers, headless browsers and HTTP libraries, ending with a generic bot/crawler/spider rule.
- The result says what can't be known: Chromium's reduced user agent (minor versions 0),
  "Windows NT 10.0" for both Windows 10 and 11 (shown as "10 or 11"), the frozen macOS 10.15.7,
  iPads sending the Mac user agent, and the fixed "Android 10; K". Rule lists age; the FAQ says a
  user agent can be faked and is for statistics, not security.
- The box starts with this browser's own user agent. "Read client hints" calls
  `navigator.userAgentData.getHighEntropyValues` only on a click (Chromium browsers; others get a
  plain "not offered" line), which shows the real platform version (Windows 11 = platform version
  13 or later), architecture and model. Nothing leaves the page. Up to 200 lines are parsed at once,
  with a JSON copy of the result.

## D-145 — YAML tools with our own YAML 1.2 parser (2026-12-26)

- **YAML formatter** (T231), **YAML validator** (T232), **JSON to YAML** (T233) and **YAML to JSON**
  (T234) use our own parser and writer (`tools/dev/yaml.ts`) instead of a YAML library, so no
  dependency approval is needed. The parser covers block mappings and sequences (including
  sequences at the key's indentation and compact "- key: value" items), explicit "?" keys, flow
  collections over several lines, plain, single-quoted, double-quoted (all escapes), literal and
  folded scalars with chomping and indentation indicators, anchors, aliases, tags (with %TAG),
  directives and several documents. Errors carry a reason, line and column (tabs in indentation,
  bad indentation, unclosed quotes or brackets, unknown escapes, duplicate keys, undefined aliases,
  a second colon on a line, malformed block headers); nesting is limited to 400 levels and alias
  expansion to a million values.
- Values follow the YAML 1.2 core schema. Because many tools still read YAML 1.1, plain values that
  1.1 reads differently (yes/no/on/off/y/n in any case, leading-zero octals, base-60 numbers,
  underscores) are reported as warnings, and JSON to YAML quotes them. `<<` merge keys are applied
  (explicit keys win). YAML to JSON keeps integers exact through the existing JSON tree
  (`json-format.ts`): hex and octal become decimal, .inf/.nan become null with a warning, keys that
  are collections become their JSON text, and several documents become one array.
- The formatter re-indents from the syntax tree: comments on their own lines stay before the
  entry they precede, end-of-line comments stay on their line, comments inside [ ] or { } move to
  the line above, scalar styles, anchors, aliases and tags are kept, block scalars keep their lines
  (adding an indentation indicator when the first line starts with a space). It refuses files with
  duplicate keys or broken aliases instead of rewriting them.
- Tests compare our results with libyaml through the Ruby that ships with macOS (skipped when it is
  missing) on samples, the repository's workflow and node_modules YAML files: same data before and
  after formatting, formatting is stable, and JSON written as YAML reads back unchanged in libyaml,
  a YAML 1.1 reader. The text box now also opens .yaml, .yml, .js and .css files.

## D-146 — Annotate PDF with standard annotations and their own appearances (2026-12-26)

- **Annotate PDF** (T014) adds highlights, freehand pen strokes, rectangles, ellipses, arrows and
  sticky notes drawn on a page preview. Each mark is written as the matching standard annotation
  (Highlight with QuadPoints, Ink with InkList, Square, Circle, Line with an open arrow end, Text)
  with its own appearance stream, colour, border width, dates and a unique name, so readers that
  don't build appearances themselves still show it the same way, and it stays movable, editable
  and deletable in Acrobat, Preview and browsers. Highlights use the Multiply blend mode, so the
  text under them stays readable; page content is not changed.
- Note text is stored as UTF-16 in /Contents and shown by the reader in its own font, so notes need
  no embedded font and are not blocked by the Unicode font decision (D-095). Note icons keep their
  size and stay upright (NoZoom, NoRotate).
- Positions are shares of the page as shown and are mapped through the crop box and /Rotate with
  the stamp tools' helpers; unit tests read the result back with PDF.js on pages rotated 90 and
  270 degrees and with crop boxes.
- "Drawn into the page" paints the same appearances into the page content as form XObjects
  (existing content is wrapped in q/Q first); notes always stay annotations. Existing annotations,
  links, fields and bookmarks are kept. The site tests' example of a planned tool moved from
  Annotate PDF to Edit existing PDF text.

## D-147 — PDF to Word, HTML and EPUB with our own layout rebuilder (2026-12-26)

- **PDF to Word** (T041), **PDF to HTML** (T044) and **PDF to EPUB** (T050) share one layout
  rebuilder (`tools/pdf/convert/layout.ts`), a pure function over the text pieces, picture boxes
  and small filled shapes PDF.js reports for each page. No new dependency: the output is written
  by the existing DOCX writer, the DOCX-to-HTML renderer and the EPUB packager.
- Rows are formed from pieces on one baseline and split at wide gaps; a page is read as two
  columns only in bands where both sides hold full-width lines and a gutter stays empty, so a
  title or table across the page keeps its place. Paragraphs break on larger gaps, indents,
  outdents, a change of size, a short line ending a sentence or a list marker, and continue across
  pages and columns when the sentence does. Words split by a hyphen at a line end are joined when
  the next line starts in lower case.
- Headings are lines in a larger size than the body text (each distinct size a level), or short
  lines entirely in bold. Lists come from bullet and number markers or from small filled shapes
  left of the line (how Chromium and Word draw bullets); levels follow the indent. Tables are
  only made from lines whose pieces start at the same positions in two to twelve columns, so
  prose is not cut into cells. Fonts give bold, italic and monospace runs; superscripts are kept.
- Lines repeated in the top or bottom tenth of at least half of the pages, and page numbers, are
  left out by default (an option keeps them). Pictures at least 16 pt on each side are kept in
  reading order, as PNG, or JPEG when large and opaque, scaled to about 220 DPI at their size on
  the page; a full-page picture under text (a scan with a text layer) is skipped.
- Text drawn at an angle is left out and counted. Pages without any text (blank pages, scans and
  photos of text) are counted and keep only their pictures; with pictures turned off a scan gives
  the "no text found" message (OCR is not available). Exact positions, fonts, colours and
  vector drawings are not reproduced; the tool pages say this before and after converting.
- The EPUB is split into chapters at the top heading level used at least twice (or every 400
  blocks without headings), with a table of contents of up to three heading levels, the PDF's
  title and author when present, else the first heading and the file name. Unit tests read the
  DOCX and EPUB back with our own readers; the e2e tests check all three files and that nothing
  is uploaded.

## D-148 — PDF to Excel with our own table finder (2026-12-26)

- **PDF to Excel** (T042) finds tables in the text positions PDF.js reports, with the line
  helpers of the layout rebuilder (D-147), and writes them with our XLSX writer; no new
  dependency. Pieces on one baseline are split into cells at gaps of about one character (or at
  three or more spaces inside one piece, as in monospace reports).
- A table is a run of lines with two or more cells; up to two single-cell lines inside it are
  kept as wrapped cells. Lines with two or more cells of five words or more are running text (two
  text columns, or wide justification) and end a table, so a two-column article isn't read as a
  table and doesn't hide the gaps of a real one. Columns are the x ranges between gaps that at
  most a fifth of the rows cross (so a heading spanning two columns in a long table doesn't merge
  them); each cell goes to the column it starts in, so right-aligned numbers stay together.
- A line closer to the previous one than 0.85 of the table's usual row gap, with text only in
  later columns (or a single text cell) and no numbers, is a wrapped cell and is joined to the
  row above. Empty columns are dropped.
- Numbers: thousands separators (the other mark, spaces, narrow spaces, apostrophes, in groups
  of three), parentheses and a trailing minus are read, and the cell becomes a plain number.
  The decimal mark is taken from what most numbers in the tables use, or chosen. Values with
  currency or percent signs, dates, codes with leading zeros and digit strings longer than 15
  stay as text, so nothing is misread; the tool says so.
- "All text" keeps every line: tables in their columns and other lines cell by cell from column
  A. Output is one sheet with tables separated by an empty row, or a sheet per page. Repeated
  headers, footers and page numbers are left out by default. When no table is found the options
  stay on screen so "All text" can be chosen at once; scans without text give the "no text" message.

## D-149 — XLS to XLSX and XLSX to XLS with our own compound file and BIFF code (2026-12-26)

- **XLS to XLSX** (T184) and **XLSX to XLS** (T185) join the spreadsheet converter of XLSX to
  ODS (same screen: preview, typed values, bold first row). No new dependency: `cfb.ts` reads and
  writes compound files (MS-CFB: FAT, DIFAT past 109 FAT sectors, mini stream, directory tree)
  and `xls.ts` reads BIFF8 and BIFF5 and writes BIFF8 (MS-XLS).
- Reading gives the row model of `readXlsx`: shared strings across CONTINUE records (with the
  option byte that restarts a split string), LABEL, RK and MULRK numbers, NUMBER, BOOLERR,
  FORMULA results (numbers, strings from the STRING record, booleans, errors), dates and times
  from built-in and custom number formats and the 1904 date system, and Excel 5/95 text in the
  workbook's code page. Formulas give their stored results and are counted; merged ranges,
  chart and macro sheets are counted and named in the result. FILEPASS or an encrypted package
  gives the "password-protected" message. Every sector chain and record is bounds- and
  loop-checked.
- Writing: a version 3 compound file with one Workbook stream (small streams in the mini
  stream), the BIFF8 globals Excel expects (fonts, three date and time formats, 15 style XFs and
  the cell XFs, the Normal style, sheet records, SST with CONTINUE records and EXTSST), and per
  sheet DIMENSIONS, cells, WINDOW2 and a frozen pane for the header option. Elapsed times use the
  built-in format 46, because the custom "[hh]" form isn't understood by every reader.
- The .xls limits (65,536 rows, 256 columns, 32,767 characters a cell) are applied and listed
  before downloading. The writer's output was opened with Apple's OfficeImport (Quick Look),
  an independent reader: sheet names, text in Turkish and Russian, numbers, dates, times and the
  bold header came through (its preview doesn't show TRUE/FALSE for XLSX either). The XLSX to
  ODS screen's message for .xls files now points to XLS to XLSX.

## D-150 — DOC to DOCX with our own Word 97 binary reader (2026-12-26)

- **DOC to DOCX** (T176) uses the screen of ODT and RTF to DOCX (font and size, statistics, the
  pictures note) and the shared DOCX writer. No new dependency: `doc.ts` reads MS-DOC on top of
  the compound file reader added for XLS (D-149) and returns the DOCX reader's document model.
- Text comes from the piece table, so fast-saved files and pieces stored out of order read
  right; 8-bit pieces are Windows-1252, the others UTF-16. Character properties come from the
  formatted disk pages, the paragraph's style chain, character styles and piece modifiers, with
  Word's toggles (on, off, as the style, opposite of the style). As in the DOCX reader a
  heading's look comes from its style, so only direct formatting stays on heading runs.
  Headings come from built-in heading styles, names and outline levels; lists from the list
  tables (bullet or number by the level's number format); tables from the in-table, depth and
  row-end properties, so tables inside tables are rebuilt, and older horizontal merges become
  spans. Fields show their results; HYPERLINK fields with web or mail targets become links.
  Hidden text and deleted revisions are dropped (tracked changes count as accepted). PNG and
  JPEG pictures are read inline (PICF in the Data stream) and floating (anchor → shape → picture
  store, embedded or in the delay stream); metafiles and bitmaps are counted as left out.
- Word 6 and Word 95 files (nFib below 0xC0) get their own message, encrypted files the
  password message. Every offset is bounds-checked; damaged list tables only drop numbering.
- Checks: unit tests build Word 97 files from the specification (a small writer in
  `tests/unit/doc-builder.ts`); Apple's own Word reader (`textutil`) opens those files with the
  same text, styles and tables, and a file written by Apple's Word writer is a fixture. The
  DOCX tools that refuse .doc files now point to DOC to DOCX.

## D-151 — PDF to PowerPoint with our own slide builder and PPTX writer (2026-12-26)

- **PDF to PowerPoint** (T043) makes one slide per page, the slide sized from the first page
  within PowerPoint's limits; pages of another shape are fitted and counted. No new
  dependency: `pptx-writer.ts` writes PresentationML (one master, a blank layout, a full theme,
  pictures stored once) with fflate, and `pdf-to-pptx.ts` turns PDF.js text positions into
  slides. The writer is shared code for later presentation tools (PPTX ⇄ ODP).
- Three kinds of slides. **Editable text on the page's look** (the default): the page is drawn
  with PDF.js while horizontal text isn't painted (the canvas's `fillText`/`strokeText` are
  intercepted), so backgrounds, shapes, charts, photos and rotated text stay in the picture, and
  where each glyph would have been and its colour are recorded. **Editable text and pictures on
  white**: text boxes and the page's own pictures as objects; very light text turns black;
  pages without text keep a picture of the page. **Pictures of the pages**: one JPEG per page.
  Page pictures are 150 DPI JPEGs; they're slide backgrounds (not moved by mistake) unless a
  page of another shape is in the deck, where all become pictures, since Apple's preview mixes
  up backgrounds and pictures in one deck.
- Text boxes: lines that stand below one another with the same size and spacing and overlapping
  columns form one box; each line stays a paragraph (indent or alignment from the line edges,
  exact line spacing, no wrapping or autofit), so the slide matches the page. Runs keep bold,
  italics, size, the drawn colour and the closest common font from the PDF font's name (Times,
  Helvetica/Arial, Calibri, Courier…; other names as written, unreadable ones the fallback).
  Text with no drawn glyph is invisible (an OCR layer) or drawn as shapes (Type 3 fonts,
  patterns): it's left out over the page's look, and on white only where it lies over a
  picture. The layout run model gained an optional `font` field (backward compatible).
- Checks: unit tests for grouping, styles, colours, sizes and the written parts; e2e tests read
  the downloaded PPTX back in all three modes; Apple's presentation reader (Quick Look) shows the
  decks with the text in place over its page.

## D-152 — PPTX to ODP and ODP to PPTX with our own presentation readers and writer (2026-12-26)

- **PPTX to ODP** (T189) and **ODP to PPTX** (T190) read a deck into the slide model of
  `pptx-writer.ts` (D-151) and write the other format. No new dependency: `pptx.ts` reads
  PresentationML, `odp.ts` reads and writes ODF presentations, fflate packs both. The model
  gained underline, strike, baseline, links, bullets and numbering, levels, spacing, insets,
  anchors, geometry, fills, lines, rotation, flips, titles, cropped pictures, connectors, tables,
  slide colours, notes and hidden slides; all optional, so PDF to PowerPoint is unchanged.
- PPTX reading follows PowerPoint's inheritance: a placeholder takes its place, body and list
  styles from the layout and master placeholder of the same index or type, then the master's
  title, body or other text style; colours go through the colour map and theme with their
  luminance, tint, shade and alpha changes; shape styles (`p:style`) give fills, lines and text
  colour; autofit shrink is applied to sizes. Groups map their children's space. Tables use
  their table style's parts (whole table, banded rows and columns, first and last row and
  column); PowerPoint's default style, Medium Style 2 – Accent 1, is built in because files
  name it without defining it. SmartArt is drawn from the drawing PowerPoint saves beside it.
  Embedded objects keep their picture where it's PNG, JPEG or GIF. Masters and layouts become
  shapes on each slide (unless the slide hides them), since the two formats' masters don't map
  one to one.
- ODP reading follows LibreOffice: styles from `styles.xml` and `content.xml` with parent
  chains and the default graphic style; outline levels from `<master>-outline<n>` presentation
  styles with the list style kept in their graphic properties; both list positioning modes;
  `draw:transform` rotation; LibreOffice's default fill and line for unstyled shapes; the first
  picture in a kept format (LibreOffice saves SVG with a PNG beside it); charts told from other
  objects by their own content. LibreOffice's symbol fonts are dropped from bullets, which then
  use the text's font.
- ODP writing: automatic styles shared by equal properties, title frames as
  `presentation:class="title"`, custom shapes with an enhanced geometry and path for each preset
  kept, pictures with `fo:clip` crops (at the picture's natural size) and mirroring, lines with
  an arrow marker and dash, tables with covered cells, notes pages, hidden pages, colour and
  picture backgrounds; the mimetype entry first and stored. 19 common presets map both ways
  (rectangles, rounded rectangles, ellipses, triangles, diamonds, parallelograms, trapezoids,
  polygons, block arrows, chevrons, a star and a cross); the rest become rectangles, and
  LibreOffice's `ooxml-<preset>` shapes are read as their preset.
- Animations, transitions, charts, media, freeform shapes and pictures in other formats are
  counted and listed before download. A password-protected PPTX (a compound file with
  `EncryptionInfo`) is told from a PowerPoint 97 deck, which gets its own message.
- Checks: unit tests on a PowerPoint-style deck (theme, master, layouts, placeholders, table
  style, group, connector, cropped picture, notes, hidden slide, SmartArt, chart) and an
  Impress-style deck, both written from the specifications, read and round-tripped through
  both formats; e2e tests convert both ways and read the downloads back; Apple's presentation
  reader (Quick Look) shows the written PPTX files. No ODP reader is installed here, so the ODP
  output is checked against the specification and by reading it back.

## D-153 — PPTX to PNG with our own slide renderer (2026-12-26)

- Context: T191 turns each slide of a PowerPoint deck into a picture. No library is approved for
  drawing slides, and the PresentationML reader of D-152 already yields every slide as shapes,
  text, pictures and tables in one model.
- Decision: draw that model on a 2D canvas with our own renderer (`tools/office/slide-render.ts`):
  - Text is laid out by our own code (measured with the canvas): words wrapped at the box width
    and split when wider than a line, line breaks, alignment, left and first-line indents with
    hanging bullets and numbers (counted across a list, restarting after other paragraphs, in
    every DrawingML numbering scheme), spacing before and after, line spacing in percent or
    points, superscript and subscript, underline and strikethrough, insets, top, middle and
    bottom anchoring and vertical text. Autofit shrinking comes from the reader.
  - Shape outlines come from one table shared with the ODP writer and reader
    (`tools/office/shape-geometry.ts`): 69 DrawingML presets as ODF enhanced paths, with
    LibreOffice's own type names (or `ooxml-<preset>`), parsed into lines and curves. Fills use
    the even-odd rule so frames and rings stay open; subpaths keep their no-fill and no-line flags.
  - Freeforms are now part of the slide model (`outline`, an enhanced path in a 21600 box):
    read from PowerPoint custom geometry written with plain numbers (lines, cubic and quadratic
    curves, arcs) and from Impress custom shapes, `draw:path` and `draw:polygon`/`draw:polyline`;
    written back as custom geometry (on a grid ten times finer, to keep their tenths) and as
    `non-primitive` custom shapes. So PPTX ⇄ ODP now keeps freeforms and 69 presets instead of
    the 19 named in D-152, and only regular polygons, measure lines and captions are left out.
  - Tints and shades are mixed with white and black in linear light, as PowerPoint and
    LibreOffice draw them (the reader used to mix gamma-encoded values): PowerPoint's default
    table style and shape outlines now come out in PowerPoint's own colours (for example
    D0D8E8 and E9EDF4 banded rows for Accent 1).
  - Fonts are asked for by name, then metric-compatible look-alikes (Carlito, Caladea,
    Liberation), then a generic family; no fonts are bundled.
  - Pictures are decoded once per deck with `createImageBitmap` and drawn with their crop,
    rotation and flips. Tables grow their rows to fit their text, as PowerPoint does.
- Output: 1280, 1920, 2560 or 3840 pixels wide (well under the 16.7-megapixel canvas limit
  for any slide shape), one slide as PNG or the chosen slides as a stored ZIP; hidden slides
  are left out unless ticked. Previews of the first 60 slides are drawn the same way.
- Not drawn, and said so: gradients and patterns (their first colour), shadows, glows,
  reflections and 3D effects, charts, video and sound (poster pictures are drawn), embedded
  objects without a picture and pictures other than PNG, JPEG and GIF.
- Checks: unit tests for the outlines (every preset parses inside its box, SVG and DrawingML
  arcs, scaling), text layout (wrapping, alignment, bullets and numbering, spacing,
  superscript) and number labels; e2e tests read pixels of the downloaded PNGs (background,
  master footer, rotated shape, grouped ellipse, cropped picture, table header, SmartArt,
  freeform and its cut-out) and the ZIP's names and picture sizes. Quick Look's render of the
  sample deck was compared by eye.


## D-154 — PPT to PPTX with our own PowerPoint 97 binary reader (2026-12-26)

**Tool:** T188 `ppt-to-pptx`. Own code in `tools/office/ppt.ts`, no new dependency. The deck is
read into the slide model the PPTX and ODP converters share (D-152) and written by the same PPTX
writer, so everything that writer and the slide renderer learned applies here too.

- **Finding the last save.** The "Current User" stream points at the newest user edit; each edit
  points at the one before and at its persist directory. Directories are applied oldest first, so
  fast saves (objects appended to the end of the stream) are read as PowerPoint shows them. When
  "Current User" is missing or broken, the last user edit in the stream is used.
- **Refused, and said so:** encrypted decks (the encrypted header token, an encryption session
  in the user edit, or an OOXML encrypted package), compound files that are other documents
  (Word, Excel), and files without the 97–2003 records (PowerPoint 95 and earlier).
- **Text.** Fonts come from the font collection. Styles are layered as PowerPoint does: the
  document defaults, the master's style for the text type and indent level (centre body and
  half or quarter bodies derive from the body style, the centre title from the title), then the
  shape's own ruler (text and bullet positions by level), then the paragraph and character runs
  of the text itself. Subtitles and centred titles show no bullet
  unless their own style asks for one. Placeholder text is taken from the outline (the slide
  list's text, referenced by index); other text from the shape's text box. Numbering comes from
  the PowerPoint 2000 extension (`StyleTextProp9Atom`), whose scheme numbers follow DrawingML's
  order. Hyperlinks are kept for web and mail targets; links to other slides or files are not.
- **Shapes.** 86 Office Art shape types map to DrawingML presets; other types
  become rectangles. Freeforms are read from their vertices and segment list (lines, cubic
  curves, close, end) into the shared outline model. Boxes turned between 45° and 135° (or
  225° and 315°) are stored turned and are turned back. Groups stretch their children from the
  group's own coordinates. Colours may be RGB or scheme indices, resolved against the slide's or
  master's colour scheme. Placeholders and text boxes are unfilled and unlined unless their
  properties say otherwise, as PowerPoint draws them.
- **Pictures.** PNG, JPEG and GIF pictures from the picture store (embedded or in the
  "Pictures" stream) are kept as they are; device-independent bitmaps get a BMP file header.
  Windows metafiles (EMF, WMF) and PICT are left out and counted; an embedded object or chart
  comes in as its saved picture.
- **Masters.** Shapes the main master (or a title master, which takes its styles from its main
  master) draws are placed on each slide that follows the master's objects; slides with their
  own background or colour scheme keep them. Speaker notes come from each slide's notes page.
- Not carried over, and said so in the tool: animations, transitions, sounds and videos,
  gradients and patterns (filled with their first colour), and tables saved by old PowerPoint
  versions (they are drawn shapes and come in as such).
- Checks: a sample deck written from the specification (`tests/unit/ppt-builder.ts`) with a
  master, outline placeholder text, styled runs, PowerPoint 2000 numbering, a rotated ellipse, a
  cropped picture, an arrow, a group, a freeform, notes, a hidden slide and an optional fast
  save; unit tests of each part and a round trip through the PPTX writer and reader; e2e tests
  of the download (styles, link, numbering, picture bytes, notes, hidden slide) and of the
  error messages. No real PowerPoint file was available to check against, and macOS Quick Look
  does not preview the sample deck, so the reader follows the specification and LibreOffice's
  documented behaviour; files PowerPoint writes in ways the specification leaves open may lose
  formatting.
- PPTX to ODP and PPTX to PNG now point a .ppt file to this tool instead of asking for a
  re-save in PowerPoint.

## D-155 — AVI to MP4 and MP4 to AVI with our own AVI reader and writer (2026-12-26)

**Tools:** T127 `avi-to-mp4` and T132 `mp4-to-avi`. Own code in `tools/video/avi/`, no new
dependency. Both run in the re-encoding worker, because each direction may have to decode and
encode something with WebCodecs; everything the target can hold is copied byte for byte.

- **Reading AVI.** The 'AVI ' RIFF and every OpenDML 'AVIX' RIFF after it are walked. Chunks come
  from the OpenDML indexes (a super index per stream pointing at `ix##` standard indexes) when
  every stream has one, else from the legacy `idx1` index (offsets from the `movi` list or, as
  some writers store them, from the file start), else from a walk through the `movi` lists and
  their `rec ` lists. Palette changes and index chunks are not taken for data.
- **Times.** AVI stores frames in decode order with one time slot each; empty chunks are dropped
  frames that keep their slot. H.264 frames get their display times back from the picture order
  count in each first slice header (POC type 0; types 1 and 2 have no reordering to undo): the
  sorted slot times are handed out in display order, per run between IDR pictures. MPEG-4 Part 2
  B-VOPs are shown before the anchor decoded ahead of them. DivX/Xvid "packed" chunks (a P-VOP
  and a B-VOP in one chunk, then an uncoded placeholder VOP) are split, and the B-VOP takes the
  placeholder's slot.
- **Into MP4, copied:** H.264 (start codes turned into lengths, parameter sets moved into the
  sample entry when they never change, as for Matroska in D-129; length-prefixed AVC1 streams as
  they are), MPEG-4 Part 2 (`mp4v`, the headers before the first VOP as the decoder
  configuration), MP3 and MP2, AC-3 and AAC (ADTS headers removed, the configuration made from
  them; raw AAC with its configuration from the format). Sound streams are cut into the codec's
  own frames across chunk boundaries, since AVI writers split them anywhere.
- **Into MP4, encoded again:** Motion JPEG pictures, decoded by the browser's image decoder
  (frames without Huffman tables get the standard tables of ITU-T T.81 Annex K first), encoded
  as H.264 (else VP9); PCM (8, 16, 24 and 32-bit, float) and IMA and Microsoft ADPCM sound, decoded
  by our own code, encoded as AAC (else Opus). The decoders stand in for VideoDecoder and
  AudioDecoder in the shared encoder under codec names starting `x-`.
- **Left out, and said so:** pictures in other formats (Microsoft MPEG-4 v1–v3, Windows Media
  Video, Cinepak, Indeo, DV, HEVC…), which stop the conversion with the format named, and other
  sound (Windows Media Audio, DTS, GSM…), subtitles and data streams, which are listed.
- **Writing AVI.** OpenDML: the first RIFF holds the headers (`avih`, a `strl` per stream with a
  256-entry super index, `odml`/`dmlh` with the total frame count), its `movi` data with an
  `ix##` per stream, and `idx1` for players that only read that; the rest goes into 'AVIX'
  RIFFs, each under 1 GiB with its own standard indexes. Chunks are ranges of the source file or
  new bytes, as in the MP4 writer. Sound and picture are interleaved by time.
- **MP4 to AVI, picture.** H.264 is copied as Annex B (start codes for lengths, the parameter sets
  before every keyframe) under the `H264` FourCC, in decode order, one frame per slot of the
  frame rate (written as an exact rate over scale such as 30000/1001); gaps of a variable rate get
  empty chunks. Other pictures, and pictures with a rotation setting (AVI has none), are encoded
  as H.264; without an H.264 encoder the tool says so.
- **MP4 to AVI, sound.** AAC (format 0xFF with its configuration), MP3 (MPEGLAYER3WAVEFORMAT) and
  AC-3 are copied, one frame per chunk with the frame's samples as the stream scale (variable bit
  rate, sample size 0). Other sound, or all of it when "PCM sound" is ticked, is decoded and
  written as 16-bit PCM in quarter-second chunks; this is held in memory, and more than 2 GB of
  PCM is refused.
- Not done: AVI files' MP4-unfriendly extras (palette changes, text streams), H.264 picture order
  count type 1 reordering, and B-frame display delay in written AVI files (players derive it from
  the stream, as with every AVI writer).
- Checks: unit tests of MP4 → AVI (structure, Annex B frames with parameter sets, AAC frames, the
  three index paths), AVIX parts under a lowered size limit, AVI → MP4 round trip of the B-frame
  clip (same frames, same display order on the 30 fps grid), Motion JPEG and PCM description,
  packed MPEG-4 Part 2, MP3/AC-3/ADTS framing across chunk boundaries, and the ADPCM decoders
  against the reconstruction of reference encoders; e2e tests of both tools in the browser,
  including a Motion JPEG AVI made from browser JPEGs (half without Huffman tables) with a PCM
  tone, whose MP4 keeps red and blue. No AVI from a real camera or Xvid encoder was available, so
  files built from the specification stand in for them.

## D-156 — JPG to AVIF and PNG to AVIF with our own AVIF writer (2026-12-26)

**Tools:** T061 `jpg-to-avif` and T062 `png-to-avif`. Own code in `tools/image/avif/`, no new
dependency: the backlog had AVIF encoding waiting for a WebAssembly encoder library, but
browsers with WebCodecs already carry an AV1 encoder, and an AVIF file is an AV1 key frame in
HEIF boxes, which we write ourselves.

- **Pixels.** The image goes through the shared pipeline (upright, only pixels kept) and its RGBA
  pixels are turned into 8-bit 4:2:0 planes: BT.601 matrix, full range, chroma averaged over
  each 2×2 block, odd sizes padded by repeating the last row and column and cropped again with
  the frame's visible rectangle.
- **Encoding.** One key frame per picture with `VideoEncoder` (`av01.0.LLM.08`, the level picked
  from the picture size, else the "no limit" level 31), in quantizer mode: the quality slider
  maps 100 → 0 and 0 → 63, as libavif maps its quality; the default is 65. Browsers without a
  quantizer mode get a bitrate for one frame a second at about the same quality. Without an AV1
  encoder (Safari today), the tool reports that the browser can't save this format.
- **Transparency.** When any pixel isn't opaque, the alpha channel is encoded as a second picture
  (alpha as brightness, neutral colour) at a quantizer of at most 4, nearly lossless, because
  loss at edges shows more than loss in colour. It is an auxiliary item (`auxC` with the alpha
  URN) linked to the colour item by an `auxl` reference.
- **The file.** `ftyp` (avif, mif1, miaf), `meta` with `hdlr` 'pict', `pitm`, `iloc` (32-bit
  offsets into `mdat`), `iinf` with `av01` items, `iref` and `iprp` (`ispe`, `pixi`, `av1C` and
  an nclx `colr`: BT.709 primaries, sRGB transfer, BT.601 matrix, full range), then `mdat` with
  each item's OBUs (temporal delimiters dropped). The `av1C` record is built from the sequence
  header the encoder wrote: profile, level, tier, bit depth and chroma subsampling.
- **Size claims.** Chromium's AV1 encoder works at real-time speed (about 20 ms for 1200×800). On a
  1200×800 test picture, at the same PSNR the AVIF was about 40% smaller than the browser's own
  JPG and about the size of its WebP, so the texts say "a good deal smaller than JPG" and make no
  claim against WebP.
- Not done: lossless AVIF, 10-bit and 4:4:4 output (browsers' encoders take 8-bit 4:2:0 frames),
  and keeping ICC profiles (pixels are taken from the canvas in sRGB). AVIF isn't added to the
  batch converter's targets yet (added in D-165).
- Checks: unit tests of the OBU splitter and sequence header reader on a frame from Chromium's
  encoder, the `av1C` record, the box layout with and without alpha (item locations pointing at
  the data), the colour conversion, the alpha test and the quality and level tables; browser
  tests that convert a JPG and a transparent PNG and decode the AVIF files again in the browser,
  checking size, colours and transparency, with nothing uploaded.

## D-157 — HEIC to JPG and HEIC to PNG with our own HEIF reader (2026-12-26)

**Tools:** T057 `heic-to-jpg` and T058 `heic-to-png`. Own code in `tools/image/heic/`, no new
dependency: the backlog had HEIC waiting for a WebAssembly decoder library (libheif with an HEVC
decoder). A HEIC photo is HEVC pictures in HEIF boxes; we read the boxes ourselves and let the
browser's own HEVC video decoder decode the pictures.

- **Which browsers.** Safari decodes HEIC as an image, so its own decoder is tried first.
  Elsewhere the photo is decoded through WebCodecs: Chrome and Edge have an HEVC decoder where
  the computer has one (most Macs and Windows PCs from recent years). Firefox, Chrome on Linux
  and Playwright's headless Chromium have none; the tool checks this when the photo is added and
  says so (`heic_unsupported`) instead of failing at the end.
- **Reading.** `ftyp` with a HEIF brand and no AVIF brand (now its own file kind, `heic`), then
  `meta`: `pitm`, `iinf` (`infe` versions 2 and 3), `iloc` versions 0–2 (offsets in the file or,
  with construction method 1, in `idat`; items in several extents joined), `iref` (`dimg`,
  `auxl`), `iprp` (`ipco` and `ipma` with 7 or 15-bit indexes). The primary item is an `hvc1`
  picture or a `grid` of `hvc1` tiles (rows, columns and output size from the grid data, tiles in
  `dimg` order, sharing the first tile's `hvcC`). An essential property we don't know stops the
  conversion rather than showing a wrong picture.
- **Decoding.** One `VideoDecoder` per picture, configured from `hvcC` (codec string as for MP4,
  D-129), every tile a key chunk; each decoded frame is drawn at its place in a canvas the size of
  the grid's output, so the tiles' padding falls outside it. An alpha item (`auxC`
  `urn:mpeg:hevc:2015:auxid:1` or the MPEG-B alpha URN, `auxl` to the primary) of the same size
  becomes the transparency.
- **Transforms and colour.** `clap`, `irot` (quarter turns anti-clockwise) and `imir` (axis 0
  swaps left and right, 1 top and bottom) are applied in the order of the item's properties; EXIF
  orientation is not used, as HEIF requires. An nclx `colr` is passed to the decoder as the colour
  space; an ICC profile naming Display P3 (as iPhones write) sets P3 primaries, so the browser
  converts the colours to sRGB. Other ICC profiles are not applied.
- Not done: overlay (`iovl`) and identity (`iden`) derived images, HEIF sequences, AV1 items
  inside HEIF (those are AVIF), depth and HDR gain-map pictures, which are left out.
- Checks: unit tests of the reader on two HEIC files made with Chromium's HEVC encoder (a 2×2
  tile grid cropped to 120×100 and turned, and a picture with an alpha item and a mirror), items
  in `idat`, a clean aperture, an unknown essential property, damaged and AVIF files, and the
  Display P3 check. The browser tests convert both files where the browser has an HEVC decoder
  and otherwise check the message; Playwright's Chromium has none, so the decoding itself was
  checked in a Chromium with HEVC (the app's preview browser): tiles in place, crop, rotation,
  mirror and transparency as expected, colours within 1 of the source. No HEIC photo from a real
  phone was available to test with.

## D-158 — Spreadsheet editor with our own grid and formula engine (2026-12-26)

**Tool:** T197 `spreadsheet-editor`. Own code in `tools/office/sheet/`, no new dependency. A
blank sheet is ready when the page opens; XLSX, XLS, ODS, CSV and TSV files open into it.

- **Grid.** Only the rows and columns in view are drawn (cells are absolutely placed in a large
  scrolled area, grid lines are a background), so sheets with hundreds of thousands of rows
  scroll smoothly. The grid is one focusable element (`role="grid"`, the active cell named by
  `aria-activedescendant`). Keyboard: arrows (with Shift to select, Ctrl or Cmd to jump to the
  edge), Enter, Tab, Page Up and Down, Home, Ctrl+Home and Ctrl+End, F2, Delete, Ctrl+Z and Ctrl+Y,
  Ctrl+A, Ctrl+D. Typing a character replaces the cell, F2 or a double click edits it, and the
  formula bar edits the active cell too, which is the way on phones. Text typed without key
  events (an input method's composition, dictation) works in the formula bar and the cell
  editor, not straight on the grid.
- **Copy and paste.** The grid handles the clipboard events itself: copying writes the shown
  values as tab-separated text (what Excel, LibreOffice and Google Sheets paste), and pasting reads
  tab-separated text, quoted cells included. Cells copied in the editor keep their formulas, and
  relative references move with them, except after cutting; one copied cell fills a larger
  selection.
- **Workbook model.** Each cell keeps what was typed: a value, a formula, or text forced with a
  leading apostrophe. Values are read exactly as the XLSX writer stores them (numbers, ISO dates
  and times, TRUE and FALSE), so a cell means the same thing in the editor and in Excel; "007"
  stays text. Every edit makes a new workbook that shares the unchanged rows with the old one,
  which gives cheap undo (100 steps).
- **Formulas.** Own parser for Excel's syntax: numbers, text, TRUE and FALSE, error values, A1
  references with `$`, ranges, other sheets (quoted names too), unary minus and percent, `^`,
  `* /`, `+ -`, `&` and comparisons in Excel's order (so `-2^2` is 4), commas or semicolons
  between arguments, and missing arguments. The evaluator follows Excel's coercion (text that is a
  number counts in arithmetic, empty cells are 0 or "", numbers sort before text before
  booleans, text compares without case) and errors (#DIV/0!, #N/A, #NAME?, #NUM!, #REF!,
  #VALUE!), and has 66 functions: aggregates (SUM, AVERAGE, MIN, MAX, MEDIAN, COUNT, COUNTA,
  COUNTBLANK, PRODUCT, LARGE, SMALL, SUMPRODUCT), conditions (SUMIF, COUNTIF, AVERAGEIF with
  Excel's criteria and wildcards), logic, lookups (VLOOKUP, HLOOKUP, INDEX, MATCH), maths and
  rounding, text, and dates in the 1900 system (Excel's leap day included). Values are calculated
  when shown and kept until the next edit; a circular reference shows #CIRC! and a formula with a
  mistake #ERROR!, each explained in the status line. Long chains of formulas are worked out in
  steps, so they never overflow the call stack.
- **Moving cells.** Inserting or deleting rows and columns rewrites the references in every
  sheet's formulas as Excel does: references past the change move, ranges grow and shrink,
  references to deleted cells become #REF!. Renaming a sheet renames its references, and
  deleting one turns them into #REF!.
- **Files.** The XLSX reader can now also return each cell's formula (`readXlsx(…, { formulas:
  true })`), with shared formulas expanded to every cell; without the option it behaves as
  before. The XLSX writer takes an optional per-cell override (`cell`) that stores a formula with
  its calculated value, or text that must stay text; workbooks with formulas ask Excel to
  recalculate when opened. Formulas with a function the editor doesn't have keep the value the
  file was saved with and are written back unchanged. ODS, XLS and CSV are saved as values (CSV
  for the sheet in view, with a byte-order mark so Excel reads UTF-8).
- Not done: cell formatting (fonts, colours, borders, number formats, column widths), merged
  cells, charts, pictures, comments, sorting (added in D-166) and filtering, array formulas, defined names, and
  local function names (functions are typed with their English names, as files store them). The
  page says that formatting in opened files is not kept. Nothing is stored in the browser; the
  page asks before closing while there are unsaved changes.
- Checks: unit tests of the parser and 66 functions against Excel's results, of reference
  rewriting, of the model (edits, rows, columns, sheets, paste, circular references, chains of
  5,000 formulas in both directions) and of the XLSX round trip with formulas, shared formulas and
  forced text. The browser tests type a small table with formulas and save it as XLSX, open an
  XLSX with formulas and an unknown function, insert a row, undo and redo and save CSV, and on the
  Turkish page paste cells, copy a formula, add and rename sheets and save ODS.

## D-159 — Document editor on the shared document model (2026-12-26)

- **What.** T196, a DOCX editor in the browser (`docx-visual-editor`): headings, quote and code
  paragraphs, bold, italic, underline, strikethrough, superscript, subscript, links, nested
  bulleted and numbered lists, alignment, tables and pictures. It opens DOCX, ODT, DOC, RTF, HTML,
  Markdown and text, and saves DOCX, ODT, HTML or text. No new dependency.
- **How.** The page is a `contenteditable` area that uses the browser's own editing commands, so
  typing, selection, spelling, input methods and undo behave as in any text field on the
  platform. It never holds anything the file can't: documents are drawn from the shared document
  model (`blocksToEditorHtml`), pasted and dropped HTML is converted to that model and drawn again
  (`cleanHtml`), and saving reads the page back through the HTML-to-DOCX converter
  (`editorHtmlToModel`) into the same DOCX and ODT writers the converters use. Styles, classes,
  scripts, event attributes and links other than http, https and mailto never reach the page.
- **Pictures.** PNG, JPEG and GIF are kept as they are; other pictures that are inserted are
  redrawn as PNG. Pictures in other formats inside opened files (EMF, WMF) are left out.
- Not done: fonts, colours and sizes per run (one font and size for the whole document, chosen
  when saving), headers and footers, footnotes, comments, tracked changes, text boxes, page
  size and margins, images resized on the page. The FAQ and the note under the editor say what is
  kept. Nothing is stored in the browser; the page asks before closing while there are unsaved
  changes.
- Checks: unit tests of the model-to-page round trip (a second pass changes nothing), of what
  browsers produce while editing (indented lists beside their parent, aligned blocks), of pasted
  HTML cleaning and of opening each format, also with the wrong extension. The browser tests
  type and format a document with a list, a link and a table and save DOCX (read back with the
  DOCX reader), open a DOCX and save ODT and HTML, paste HTML from a word processor on the Turkish
  page, check accessibility and refuse files that aren't documents.

## D-160 — Presentation editor on the shared slide model (2026-12-26)

- **What.** T198, a presentation editor in the browser (`presentation-editor`). It opens PPTX,
  ODP and PPT (the readers resolve layouts, masters and themes into positioned shapes), and
  saves PPTX or ODP with the existing writers. No new dependency.
- **Drawing.** The slide and its thumbnails are drawn on canvases by the same renderer as PPTX to
  PNG, so the editor shows what the converters produce. Above the canvas, each shape has a
  transparent, focusable box (a button with the shape's kind and text as its name) that takes
  clicks, drags, the resize handles and the keyboard.
- **Text.** A text box is edited in place: its paragraphs are turned into HTML with each run as a
  styled span that names the run it came from (`paragraphsToHtml`), the browser edits that HTML,
  and on leaving the box it is read back (`htmlToParagraphs`): each top-level element is a
  paragraph that keeps the settings of the one it was split from, and each piece of text keeps its
  run, with bold, italic, underline, strikethrough, colour and size changed in place on top. Run
  colours and font names reach the page only as plain values. Formatting buttons used outside a
  box apply to the whole box.
- **History.** Every edit makes a new deck object; moves and resizes are shown at once and
  recorded when the pointer is let go. Undo keeps 100 steps.
- **Saving.** Empty text boxes without fill or outline (the prompts of new slides) are left out.
  Master and layout shapes, which the readers draw on each slide, are saved on each slide.
- Not done: text in tables, rotating shapes and resizing rotated ones (they can be moved), crop,
  shape and line styles, charts, animations and transitions, slide masters and layouts, and a
  slide show. The FAQ says what is kept.
- Checks: unit tests of the slide and shape edits (layouts, reordering, restacking, resizing from
  each handle with and without the ratio, tables, lines), of whole-box formatting, of leaving out
  empty boxes, and of the text round trip including what Chrome produces while typing (cloned
  paragraphs and spans, <b>, <font>, inline styles, line breaks, loose text). The browser tests
  type on a new deck's title and body, add slides, a text box and a picture, move and resize
  shapes, undo and save PPTX (read back with the PPTX reader); open a PPTX, reorder, duplicate,
  hide and delete slides, write notes and save ODP; check accessibility; and refuse files that
  aren't presentations.

## D-161 — Resistor colour code calculator (2026-12-26)
T491, left out of D-083 because it needs a band picker, gets its own tool
(`tools/engineering/ResistorColorCodeTool.tsx`) over a unit-tested module
(`tools/engineering/resistor-code.ts`). The colours follow IEC 60062:2016: digits black to white;
multipliers pink (10⁻³), silver, gold and black to white (10⁹); tolerances silver ±10 %, gold ±5 %,
red ±2 %, brown ±1 %, green ±0.5 %, blue ±0.25 %, violet ±0.1 %, orange ±0.05 %, yellow ±0.02 %
and grey ±0.01 %, and ±20 % without a band; temperature coefficients black 250, brown 100, red 50,
yellow 25, green 20, orange 15, blue 10, violet 5 and grey 1 ppm/K. Three and four bands hold two
significant digits, five and six hold three; the sixth band is the temperature coefficient.
Each band is a labelled native select with a swatch beside it, so the picker works with the
keyboard and screen readers, and a drawing shows the resistor with the tolerance band set apart.
Reading gives the value, tolerance, range, temperature coefficient, the letter code (R47, 4K7,
1M0, followed by the tolerance letter) and which IEC 60063 series (E6, E12, E24, E48, E96) hold
the value; when the code is not a standard value and the bands read from the other end give one,
that reading is offered. For that hint a value is standard when it is in E24, or for three-digit
codes in E24 or E96: a two-digit value such as 21 is in E96 only as 210, which two digits can't show. Writing turns a value (4.7k, 4k7, 220) into bands, or one black band for a
zero-ohm link, and explains when a value needs more digits than the bands hold or is outside the
range the multipliers reach. Changing the band count keeps the value when the new count can hold it.

## D-162 — Text in table cells in the presentation editor (2026-12-26)
Table cells are edited like text boxes (D-160): with the table selected, a click on a cell opens
the in-place editor over that cell, with the cell's fill (or the slide's background) behind it,
and its text is read back into the cell run by run. Tab and Shift+Tab keep the text and move to the
next or previous cell, skipping covered ones; the text tools (size, bold, italic, underline,
colour, alignment, bullets, numbering) act on the selected cell. The editor is placed from
`tableLayout` in `slide-render.ts`, the same layout the slide renderer draws with, so it sits
exactly on the cell, rows grown to fit their text included. While typing, a cell can grow past its
row; the table is laid out again when the text is committed. Rows and columns are added and
removed in D-163.

Extracting the layout fixed a renderer bug: rows hold one cell per grid column, cells covered by a
spanning one included (as PPTX and ODP store them), but the renderer advanced past a spanning cell
by its span and then again for each covered cell, so cells to the right of a horizontal merge were
not drawn. This affected PPTX to PNG as well. The layout now takes a cell's column from its
position in the row.

## D-163 — Tables, rows and columns in the presentation editor (2026-12-26)
New tables (3 × 3, 60 % of the slide's width, thin black borders) are added from the toolbar.
With a table selected, the table tools insert a row above or below, or a column left or right, of
the selected cell (after the last row or column when no cell is selected), and delete the
selected cell's row or column; the last row and column can't be deleted. `table-edit.ts` keeps
merged cells whole: a cell spanning across the insertion point grows over the new row or column,
a deleted row or column shrinks the spans across it, and a spanning cell that starts in it hands
its text and the rest of its span to the next cell. New cells take the fill and vertical alignment
of the cells they are copied from. A new column is as wide as its neighbour and the table grows,
unless that takes it past the slide's right edge: then all columns narrow in proportion so the
table ends at the edge. Merging and splitting cells, column widths dragged with the mouse and cell
borders and fills are not offered yet.

## D-164 — Blur or pixelate only chosen areas of an image (2026-12-26)
Blur image (T085) and Pixelate image can work on chosen areas instead of the whole picture, to
hide faces, number plates or details. "Chosen areas only" shows the image with an area editor:
drag on the picture to draw an area, drag an area to move it or its corners to resize it, or set
its position and size in pixels. For keyboard use, "Add area" puts a quarter-size area in the
middle and focuses it; the arrow keys move a focused area (Shift: 10 pixels), Alt and the arrow
keys resize it and Delete removes it. Each image keeps its own areas; with several images, a button
on each row picks the one shown in the editor, and running is blocked until every image has an
area. The areas preview the effect live: blur with a CSS `backdrop-filter` of the same strength as
the thumbnails' preview, pixelate with a small canvas of one pixel per block shown stretched
without smoothing.

`applyAdjustment` takes the areas in pixels of the finished image. A blurred area is computed on a
copy of the area plus the blur's reach (three box passes), so the pixels inside come out as a blur
of the whole image would make them while every pixel outside the areas is left exactly as it was;
pixelate blocks start at each area's top-left corner, so the blocks fit the area rather than the
image's grid. The other adjustments still apply to the whole image. A solid cover for passwords or
account numbers (which the pixelate FAQ recommends) and elliptical areas are not offered yet.

## D-165 — AVIF as a target of the batch image converter (2026-12-26)
The batch image converter (T074) writes AVIF as well as JPG, PNG and WebP, with the encoder of
D-156 (the browser's AV1 encoder, in the image worker). Choosing AVIF shows the same note as the
AVIF tools (current Chrome and Edge have the encoder; where it is missing, the run ends with the
"can't save in this format" error), and moves the quality from 90 to 65, the AVIF tools' default,
while the user hasn't changed it; going back to another format restores 90 the same way. No
capability probe runs before the user asks for AVIF, so the page loads no encoder it doesn't need.

## D-166 — Sorting rows in the spreadsheet editor (2026-12-26)
"Sort" opens a panel for the selection or, when one cell is selected, for the block of filled
cells around it (Excel's current region: no filled cell touches it from outside, diagonals
included); the block is selected so the user sees what will move. The panel names the range and
offers the column to sort by (titled with the header cell when there is one), "First row is a
header (stays in place)", and Ascending or Descending. The header is guessed as Excel does when the
first row holds only typed-in text and there is more than one row; the user can change it.

`sort.ts` orders rows by the calculated value of the chosen column, in Excel's order: numbers,
then text (compared without regard to case, by the page's locale), then FALSE and TRUE, then
errors, with empty cells last whichever way the sort goes; equal rows keep their order. Only the
range's columns move. Formulas in moved cells are moved as if copied (relative references shift by
the rows moved), so a formula that refers to its own row keeps doing so, while references from
outside the range keep pointing at the same cells, as in Excel and LibreOffice. Values the opened
file stored for formulas the editor doesn't calculate move with their cells. The sort is one step
of undo. Filtering, sorting by several columns and sorting columns left to right are not offered
yet.

## D-167 — Find and replace in the spreadsheet editor (2026-12-26)
"Find" (or Ctrl+F / Cmd+F with the grid focused; Ctrl+H opens it with Replace) shows a search bar
over the grid. Like Excel's default ("Look in: Formulas"), it searches what is typed in the cells
of the sheet on screen, formula text included, row by row from left to right; "Match case" and
"Whole cell" narrow it, and the text is matched literally. Enter and the arrows go to the next or
previous match after the selected cell, wrapping around; the status says which match is selected
("2 of 5", or "– of 5" when the selected cell isn't one). Replace changes every occurrence in the
selected matching cell and moves to the next match; Replace all changes every matching cell in one
step of undo and says how many. Replaced text goes through the same input rules as typing (TRUE and
FALSE in capitals). The browser's own Ctrl+F still works everywhere else on the page. Searching the
calculated values of formulas, all sheets at once, and regular expressions are not offered.

## D-168 — Merging, splitting and colouring table cells in the presentation editor (2026-12-26)
With a table cell selected, the table tools merge it with the cells to its right or below, split
a merged cell back into single cells, and set or remove its fill colour. Merging right takes the
strip of cells beside the cell, as tall as the cell; merging down takes the strip under it, as
wide as the cell. The strip grows to whole cells (a two-row cell beside a one-row cell takes both
rows), and a merge that would cut a cell in two, or that starts at the table's last column or
row, is not offered (its button is disabled). The text of the absorbed cells is added after the
cell's own, paragraph by paragraph and in reading order, as PowerPoint does; empty cells add
nothing. Splitting keeps all the text in the first cell and gives the new cells the merged cell's
fill and vertical alignment and no text, also as PowerPoint does. Each change is one step of undo.
The table model's spans (gridSpan/rowSpan with hMerge/vMerge in PPTX,
number-columns-spanned/number-rows-spanned with covered cells in ODP) and cell fills were already
read, drawn and written, so saved files open merged and coloured in PowerPoint and Impress.
Merging a rectangle chosen by dragging across cells, and splitting a cell into more cells than it
covers, are not offered.

## D-169 — Find and replace in the document editor (2026-12-26)
"Find and replace" in the toolbar (or Ctrl+F / Cmd+F with the caret in the document; Ctrl+H opens
it with Replace) shows a search bar in the sticky toolbar. The page is searched block by block
(paragraphs, headings, list items, table cells; a line break or a picture also ends a stretch of
text), so a match may run across formatting inside a block ("ca" in bold, "t" plain) but never
from one block into the next. "Match case" and "Whole words" (no letter or digit of any script
just before or after) narrow it; the text is matched literally, and no-break spaces, which
browsers leave in some typed text, are found as spaces. Matches are marked with the CSS Custom
Highlight API, the current one in its own colour, so the document's HTML is never touched to show
them; where a browser lacks the API the count, the stepping and replacing still work without the
marks. Enter and the arrows go to the next or previous match from the caret, wrapping around, and
the match is scrolled into the part of the page the sticky bars leave visible; Escape closes the
bar with the current match selected in the document. The matches are found again whenever the
page changes while the bar is open.

Replacing goes through the browser's own editing (the current match selected, then insertText, or
delete for an empty replacement), like every other change in this editor (D-159): the replacement
takes the formatting of the match's first character, and the browser's undo takes it back. Replace
all does the same for every match, last first so the others stay where they are. The browser's
undo history has no way to group several changes, and rewriting the whole page as one change
(insertHTML) was tried and rejected because the browser restructures the page (paragraphs moved
inside the heading before them), so each replacement is its own step of undo; the FAQ says so.
Regular expressions and searching by formatting (styles, fonts) are not offered.

## D-170 — Column widths in the spreadsheet editor (2026-12-26)
Columns can be made wider or narrower: by dragging the right edge of a column's letter (only that
column changes), by double-clicking that edge to fit the column to the text it shows, or with
"Width", which sets an exact width, fits the columns to their text or puts back the default width
for every selected column and works from the keyboard (the letters are hidden from assistive
technology, as before). Each change is one step of undo.

- Unit: widths are kept in Excel's own unit, the one in a sheet's `<col width>`: characters of the
  default font's widest digit, padding included, about seven pixels each (64 pixels = 9.140625,
  cut to 1/256 as Excel does). OpenDocument lengths (in, cm, mm, pt, pc, px) are converted at 96
  pixels to the inch and written back in inches. A shared module (`tools/office/col-width.ts`)
  holds the conversions.
- Files: the XLSX and ODS readers return widths only when asked (`widths: true`), so other tools
  and their tests see the same sheets as before. Column ranges that run to the sheet's edge
  (Excel's `max="16384"`, LibreOffice's columns repeated a thousand times) are cut a little past
  the data (64 columns, or the data's width when wider). Hidden columns are shown at their stored
  width, and a sheet's own default width (`defaultColWidth`) is not read: columns without a width
  keep the editor's default. The writers use a set width as it is and keep fitting the other
  columns to their text, as they always have, so files from other tools are unchanged.
- Editing: inserted columns have the default width and deleted ones take theirs away; sorting
  moves rows only. Fitting measures the shown text of the first 20,000 rows in the grid's font.
- The grid now places columns from their widths (offsets and a binary search for what is in view
  and what is clicked); the column lines are drawn per column instead of as a repeating
  background. The letter and row-number strips are `overflow: clip`, so nothing (a script or a
  test scrolling an element into view) can scroll them out of step with the grid.

## D-171 — Text colours and highlights in documents (2026-12-26)
The document model's runs gain a text colour and a highlight (`color`, `highlight`: six hex digits,
none for the automatic colour), and the document editor can set and clear both.

- Reading: DOCX `w:color` (not "auto") and `w:highlight` (Word's sixteen names) or, failing that,
  `w:shd` shading, from the run's own properties only (a tracked change's old properties are not
  read). ODT `fo:color` (unless `style:use-window-font-color`) and `fo:background-color`. HTML
  `<font color>` (what the browser's own editing writes), CSS `color` and `background-color` (hex,
  `rgb()`, a few names), `mso-highlight` from Word's clipboard, and `<mark>` as yellow. Black text
  is treated as the automatic colour and white behind text as no highlight, so text pasted from a
  web page in its default colours stays plain.
- Writing: DOCX writes a highlight that is one of Word's colours as `w:highlight` (so Word's own
  highlight button clears it) and any other as `w:shd`; ODT writes `fo:color` and
  `fo:background-color`; the HTML export and the editor draw a span with those colours. The colour
  conversions live in `tools/office/text-color.ts`. The conversions between DOCX, ODT and HTML that
  use these readers and writers now keep colours too; RTF and Word 97 files are read without them.
- Editing: "Text colour" and "Highlight" open a row of colours (eight text colours, five of Word's
  highlight colours), "Automatic" or "No highlight", and "Custom", a colour picker applied when it
  closes rather than at every colour passed on the way. Colours go through the browser's own
  editing commands (`foreColor`, `hiliteColor`), so each is one step of the browser's undo, as the
  other formatting is (D-159); "Automatic" writes black, which is read back as no colour.
- The editor's page is now white paper in both themes (the light theme's colours are set on it),
  so colours and highlights look as they will in print and stay readable in the dark theme.

## D-172 — Cell formatting in the spreadsheet editor (2026-12-26)
Cells can be bold, italic, underlined and struck through, have a text colour, a fill and a
horizontal alignment. Before this, opening a formatted workbook and saving it lost all of that.

- Model: a sheet's `styles` is a grid of `CellStyle` objects (`tools/office/cell-style.ts`) beside its
  values, rows shorter or missing where cells have none, one shared object per look as read. Colours
  are six hex digits; black text is the automatic colour.
- XLSX, read only when asked (`styles: true`, so other tools see the same sheets): the cell's `s`
  format, else its row's (`customFormat`), else its column's (`<col style>`); fonts' b, i, u,
  strike and colour, solid fills only, and left, centre (with centre across selection) or right
  alignment. Colours may be ARGB, theme colours (with the theme's first four swapped as Excel does,
  and `tint` applied to HSL lightness) or indexed (the legacy 64-colour palette). Formatting past the
  data is not read. Writing keeps the five fixed cell formats and adds one per look and number
  format, with the fonts and fills it needs, so files without formatting are written as before.
- ODS: automatic and named cell styles, each over its parent; a cell's own style, else its column's
  default cell style. Alignment counts only when fixed (not `text-align-source="value-type"`).
  Writing adds one automatic style per look (and date format).
- XLS and CSV are saved without formatting; XLS files are read without it.
- Editing: buttons for bold, italic, underline and strikethrough (Ctrl+B, Ctrl+I, Ctrl+U), text
  colour and fill (a row of colours, automatic or no fill, and a picker applied when it closes),
  alignment (pressing the active cell's own alignment again goes back to aligning by value type) and
  clearing the formatting. A toggle follows the active cell, as in Excel. Each change is one step of
  undo and covers the selection (at most a million cells). Formatting moves with its cells when rows
  and columns are inserted or deleted and with its rows when sorting; typing, pasting and clearing
  cells keep it, as Excel's Delete does.
- Drawing: fills are a layer under the selection and the text, and the selection is now a
  translucent tint so a selected fill still shows. The cells are white paper in both themes (the
  light theme's colours are set on the grid, as on the document editor's page, D-171), so colours
  look as they will in Excel.


## D-173 — Number formats in the spreadsheet editor (2026-12-26)
Numbers show in their cells' formats (1,234.50, 25.60%, $4.50, 1.23E+04, 15K) instead of as the bare
values they were shown as before, and the formats can be chosen and are kept in XLSX and ODS files.

- Engine (`tools/office/num-format.ts`, own code, unit-tested): Excel format codes with up to three
  sections (positive, negative without its sign, zero; an empty section shows nothing), `0 # ?`
  placeholders, the point, thousands separators and scaling commas, percent, scientific notation,
  quoted and escaped text, `_` spaces, `*` fills dropped, `[$€-407]` currency, and the eight colours
  of `[Red]`-style names. Rounding is half away from zero on the decimal digits, as in Excel.
  Fractions, conditions (`[>100]`), text sections and numbers above 1e21 are shown in General, so a
  code the engine can't follow never shows a wrong number. Excel's built-in formats are known by id.
- Model: the code is part of a cell's `CellStyle` (`numFmt`), so it moves, sorts and undoes with
  the rest of the formatting (D-172). General is no code.
- XLSX: read from the cell format's `numFmtId` (the file's own codes, else the built-in ones), except
  dates, which are still read as year-month-day text, and text (`@`). Written with built-in codes by
  their id and others from id 167 on.
- ODS has no codes: number, percentage and currency styles are parts (decimals, minimum digits,
  grouping, display factor, text, a colour) with `style:map` for the sections. They are read into an
  equivalent code (`tools/office/odf-number.ts`) and written from one; a code with text between its
  digits (`000-0000`) is saved there without its format. Fractions and calendars are not read.
- Editing: a menu with General, number, whole number, percent, currency ($, €, £, ₺, ₽) and
  scientific, each showing an example, plus the cell's own code when it is another; buttons add or
  remove a decimal place in each section, starting from the decimals a General number shows. The
  formula bar shows the number itself, and fitting a column's width measures the formatted text.
- Dates keep the year-month-day display: date and time format codes are not drawn yet (since
  added, D-174).

## D-174 — Date and time formats in the spreadsheet editor (2026-12-26)
Dates and times show in their cells' formats (1 March 2024, 01.03.2024 14:30, 2:30 PM, 36:00:00)
instead of always as year-month-day, and the formats are kept in XLSX and ODS files.

- Engine (`tools/office/date-format.ts`, own code, unit-tested), used by `formatNumber` (D-173) when
  a code's first section has date or time parts: y, m, d (numbers, month names, weekdays), h, m, s
  (an m after hours or before seconds is minutes, as in Excel), fractions of a second, AM/PM and A/P,
  elapsed [h], [m] and [s], colours, and a `[$-41F]`-style locale for the names. Serials are Excel's
  1900 system with its 29 February 1900; times are rounded to the second (or to the fractions shown)
  and the units then cut, not rounded, as Excel shows them. Negative serials and years past 9999,
  eras and Buddhist years are shown as usual instead.
- Names: month and weekday names come from the browser's own locale data, in the page's language
  unless the code names a locale, as Excel uses the system's. Digits and the separators of number
  codes stay Excel's English ones, as typed numbers, formulas and General numbers in the editor do.
- Cells: a date cell's value is already its serial (D-158), so the format only changes what is drawn;
  the formula bar keeps the year-month-day text. A number or a formula's result can be given a date
  format too, and a date a number format (it then shows as its serial, as in Excel). Decimal places
  don't change dates.
- XLSX: a date cell's format code is read with it (the built-in ones by id, except the locale's own
  short date and date with time, 14 and 22, which show as year-month-day); a code that shows
  year-month-day or hours:minutes:seconds needs none, since date cells are read as such text. Written
  as the cell's own format, built-in codes by their id.
- ODS: date and time styles are read into codes and written from them (an elapsed first unit as
  `number:truncate-on-overflow="false"`); eras, quarters and weeks of the year have no code, and their
  cells show year-month-day.
- The format menu adds dates (2024-03-01, 01.03.2024, 01/03/2024, 3/1/2024, 1 March 2024), a date
  with time, times (14:30, 2:30 PM) and a duration ([h]:mm:ss).

## D-175 — Merged cells in the spreadsheet editor (2026-12-26)
Merged cells are shown as one cell, can be merged and split, and are kept in XLSX and ODS files.
Before this, a title merged across a table showed in its first column and lost its merge on saving.

- Model: a sheet's `merges` lists ranges (`tools/office/merges.ts`, unit-tested), each at least two
  cells, none overlapping. The top-left cell holds the value and the formatting shown; the others are
  covered and not drawn. Looking up a cell's range files the ranges by blocks of 64 rows, so sheets
  with many ranges stay quick.
- Merge and centre (one button, pressed when the selection touches a merged range, which it then
  splits): the selection becomes one range with any ranges it touches, the top-left value is kept and
  centred and the other cells are cleared, as Excel does after its warning. Here there is no warning:
  Ctrl+Z brings the cleared cells back. Splitting keeps the value in the top-left cell.
- Selection as in Excel: a selection grows until it holds every range it touches (the name box shows
  that range), a click inside a range selects its top-left cell, and arrows, Enter and Tab step from
  the far edge of the range in their direction. Shift and an arrow grow from the edge of what the
  selection already holds.
- Inserted and deleted rows and columns move ranges as Excel does: a range grows when lines are
  inserted inside it and shrinks when some of its lines are deleted, and goes when one cell is left.
  Rows whose sorted part touches a range can't be sorted (the sort panel says so), as in Excel.
  Fitting a column's width leaves out merged cells that span columns, as Excel does.
- Drawing: each range in view is one cell over the grid lines (with the top-left cell's fill), its
  text on the bottom line, as Excel puts it by default; the active cell's outline covers the range.
- XLSX: `<mergeCells>` read (with `merges: true`, so other tools see the same sheets) and written
  after the sheet data. ODS: cells with `table:number-columns-spanned` and `-rows-spanned` read, and
  written with the cells they cover as `table:covered-table-cell` (which were already read as empty).
  Ranges that overlap an earlier one or lie past the sheet's limits are dropped when reading.
- XLS and CSV are saved without merged cells, and XLS files are read without them.

## D-176 — Cell borders in the spreadsheet editor (2026-12-26)
Cell borders are shown, can be drawn from a borders panel and are kept in XLSX and ODS files. Before
this, the lines of tables and invoices were not shown and were lost on saving.

- Model: each edge of a cell is its own style key (`borderTop`, `borderBottom`, `borderLeft`,
  `borderRight`) holding one of Excel's 13 line styles with an optional colour ("thin", "medium
  1F4E79"); black is the automatic colour and is kept without one (`tools/office/cell-border.ts`,
  unit-tested). Borders are part of the cell style, so they move with sorting, inserting and fill, and
  undo brings them back, like the other formatting.
- Panel (one button beside the fill colour): all borders, outside borders, top, bottom, left, right
  and no border, drawn in the chosen line (thin, medium, thick, dashed, dotted or double) and colour
  (automatic or one of the text colours). Outside and the one-edge buttons draw on the selection's own
  edges; no border takes away the selected cells' own edges. As in Excel, a line belongs to the cell
  whose edge it is: a neighbour's edge on the same grid line is drawn too.
- Drawing: each edge is a line on its grid line, above the fills, in a width (1, 2 or 3 pixels) and
  CSS style close to Excel's (dash-dots as dashes, hair as dots); edges inside a merged range are not
  drawn.
- XLSX: `<borders>` read with theme and indexed colours, `start` and `end` as left and right (strict
  files), diagonals left out; written as one border per combination of edges used.
- ODS: `fo:border` and each edge's own attribute read (an edge's own one wins, `none` takes the line
  away), with widths up to 1.25pt thin, up to 2.25pt medium and wider thick; written as one
  `fo:border` when all four edges are the same. Dash-dots and hair lines are written as dashes and dots,
  the styles every reader knows.
- XLS and CSV are saved without borders, and XLS files are read without them.

## D-177 — 7z archives in Inspect archive contents (2026-12-26)
Inspect archive contents lists 7z archives, which it used to name and turn away.

- The 7z reader of Extract 7Z (D-140) reads its headers through a byte source (`read7zHeaders`):
  the start header, the headers at the end and, when those are compressed as 7-Zip writes them by
  default, their packed bytes, which are decoded. File data is not read, so archives of any size
  within the tool's limit are listed at once. `open7z` keeps its signature and reads from memory.
- A file alone in its block gets the block's packed size, so the ratio warning works for the usual
  bomb (one huge file); files packed together in one block (solid) get no packed size of their own,
  and the summary shows the packed size of the whole archive. Methods are the block's coders
  ("BCJ + LZMA2", "LZMA2 + 7zAES").
- Encrypted file names need the password, which this tool doesn't ask for: the message points to
  Extract 7Z. RAR stays recognised and explained, not listed.

## D-178 — Text sizes in documents (2026-12-26)
The document model's runs gain a size in points (`size`, in half-point steps as Word keeps them),
and the document editor can set it. Before this, every size in an opened or converted document was
lost and the whole document took the one size chosen when saving.

- The body size: the size most characters of ordinary paragraphs have (`liftBodySize` in
  `tools/office/text-size.ts`, unit-tested) becomes the document's own size (`DocxDocument.size`)
  and is taken off those runs, so the size chosen when saving still applies to the body, and the
  editor and the DOCX/ODT/RTF/DOC converters preselect it. Only text in other sizes (a title, small
  print) keeps a size of its own. Without this, files that size every run (Google Docs, RTF) would
  make the size option do nothing. Headings and code keep what they have, so headings keep their
  heading styles' sizes.
- Reading: DOCX `w:sz` from the run's own properties, and otherwise the paragraph style's size
  (following `basedOn`), the default paragraph style's or `w:docDefaults` (10 points when none, as in
  Word); headings take only their runs' own sizes. ODT `fo:font-size` in points or other absolute
  lengths through the style chain (percentages are left out, so headings keep theirs), with the
  default paragraph style's size, 12 points when none, for text without one. RTF `\fs` (24 half
  points after `\plain`). HTML: CSS sizes in points (what Word, LibreOffice and Google Docs copy) and
  `<font size>` 1–7 as 8, 10, the document's size, 14, 18, 24 and 36 points; sizes in pixels, ems or
  names are left out, so text pasted from web pages takes the document's size. Word 97–2003 files are
  read without sizes (their sizes are relative to their styles), as before.
- Writing: DOCX `w:sz` and `w:szCs`; ODT `fo:font-size` with the Asian and complex sizes; the
  editor's page and HTML export draw sizes in points, and the export's body takes the document size.
  DOCX to HTML leaves sizes out, as it leaves out fonts: its pages are meant to be styled on the web.
- Editing: a size menu (the selection's current size shown) runs the browser's own `fontSize`
  command, one step of its undo like the other formatting (D-159); it writes `<font size>`, which
  the page draws in the points above (3 as the document's size, or a heading's in a heading) and
  saving reads back. The page itself is drawn in the document's size.
- The converters' notes now say that text colours and highlights (D-171) and sizes are carried over
  where they are.

## D-179 — Fonts in documents (2026-12-26)
The document model's runs gain a font (`font`, a family name as files write it), and the document
editor can set it from a font menu. Before this, every font in an opened or converted document was
lost and the whole document took the one font chosen when saving.

- As with sizes (D-178), the font most of the body text has becomes the document's own font
  (`DocxDocument.font`, `liftBody` in `tools/office/text-size.ts`) and is taken off those runs; the
  editor and the DOCX/ODT/RTF converters preselect it as the font to save in, and only text in other
  fonts keeps a font of its own.
- Read from DOCX `w:rFonts` (the Latin font; theme fonts such as Word's default "minorHAnsi" are
  looked up in the theme part), paragraph styles and `w:docDefaults`; from ODT font faces
  (`style:font-name`, resolved to their family) and the default style; and from RTF's font table,
  text in the `\deff` font having none. Written as `w:rFonts` (all four scripts) and as ODT font
  faces declared once each.
- Pasted HTML keeps only `<font face>` (what the editor's font menu writes, with "inherit" for the
  document's font, drawn through `--doc-font`). Fonts given by CSS are left out: websites name fonts
  for their own pages (system and web fonts) that a document can't count on.
- Monospace text stays `mono` (written in Courier New), as before.
