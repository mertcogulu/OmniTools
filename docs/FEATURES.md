# Master Feature Catalog — 500 tools

Status: proposed backlog, not implemented. Names define intended operations; format families are broad category hints, not a promise that each tool supports every listed format. Each tool must have its own exact input/output schema, constraints and tests before release.

**L** = local browser candidate (some require WASM, codec checks, or libraries); **H** = heavy/hybrid candidate, try local first and benchmark before enabling an optional server; **S** = external network/server dependency. No tool is advertised as local until verified. Phases: 1 = core backlog, 2 = expansion, 3 = heavy format/media, 4 = AI/network optional. Phase 1 is not the launch gate; see MVP in PROJECT.md.

Workflow integration: file-producing tools expose typed artifacts reusable by compatible tools; text/data tools expose typed text/JSON/CSV artifacts; calculators expose structured results. Generators can act as workflow sources. External or nondeterministic actions require explicit consent and are not automatically chained.


## PDF (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T001 | Merge PDF | `merge-pdf` | L | 1 | PDF > PDF |
| T002 | Split PDF | `split-pdf` | L | 1 | PDF > PDF |
| T003 | Extract PDF pages | `extract-pdf-pages` | L | 1 | PDF > PDF |
| T004 | Delete PDF pages | `delete-pdf-pages` | L | 1 | PDF > PDF |
| T005 | Reorder PDF pages | `reorder-pdf-pages` | L | 1 | PDF > PDF |
| T006 | Rotate PDF pages | `rotate-pdf-pages` | L | 1 | PDF > PDF |
| T007 | Duplicate PDF pages | `duplicate-pdf-pages` | L | 1 | PDF > PDF |
| T008 | Insert blank PDF pages | `insert-blank-pdf-pages` | L | 1 | PDF > PDF |
| T009 | Crop PDF pages | `crop-pdf-pages` | L | 1 | PDF > PDF |
| T010 | Resize PDF pages | `resize-pdf-pages` | L | 1 | PDF > PDF |
| T011 | Add PDF page numbers | `add-pdf-page-numbers` | L | 1 | PDF > PDF |
| T012 | Add PDF text watermark | `add-pdf-text-watermark` | L | 1 | PDF > PDF |
| T013 | Add PDF image watermark | `add-pdf-image-watermark` | L | 1 | PDF > PDF |
| T014 | Annotate PDF | `annotate-pdf` | L | 1 | PDF > PDF |
| T015 | Fill PDF forms | `fill-pdf-forms` | L | 1 | PDF > PDF |
| T016 | Flatten PDF forms | `flatten-pdf-forms` | L | 1 | PDF > PDF |
| T017 | Add handwritten signature | `add-handwritten-signature` | L | 1 | PDF > PDF |
| T018 | Edit PDF metadata | `edit-pdf-metadata` | L | 1 | PDF > PDF |
| T019 | Remove PDF metadata | `remove-pdf-metadata` | L | 1 | PDF > PDF |
| T020 | Compress PDF | `compress-pdf` | H | 3 | PDF > PDF |
| T021 | Repair PDF | `repair-pdf` | H | 3 | PDF > PDF |
| T022 | Edit existing PDF text | `edit-existing-pdf-text` | H | 3 | PDF > PDF |
| T023 | Redact PDF securely | `redact-pdf-securely` | H | 3 | PDF > PDF |
| T024 | Password protect PDF | `password-protect-pdf` | H | 3 | PDF > PDF |
| T025 | Unlock PDF with known password | `unlock-pdf-with-known-password` | H | 3 | PDF > PDF |

## PDF Conversion (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T026 | PDF to PNG | `pdf-to-png` | L | 1 | PDF > PNG/JPG/TXT/JSON |
| T027 | PDF to JPG | `pdf-to-jpg` | L | 1 | PDF > PNG/JPG/TXT/JSON |
| T028 | PDF to text | `pdf-to-text` | L | 1 | PDF > PNG/JPG/TXT/JSON |
| T029 | Extract PDF images | `extract-pdf-images` | L | 1 | PDF > PNG/JPG/TXT/JSON |
| T030 | Extract PDF links | `extract-pdf-links` | L | 1 | PDF > PNG/JPG/TXT/JSON |
| T031 | Extract PDF form data | `extract-pdf-form-data` | L | 1 | PDF > PNG/JPG/TXT/JSON |
| T032 | PDF page thumbnails | `pdf-page-thumbnails` | L | 1 | PDF > PNG/JPG/TXT/JSON |
| T033 | PDF text search | `pdf-text-search` | L | 1 | PDF > PNG/JPG/TXT/JSON |
| T034 | JPG to PDF | `jpg-to-pdf` | L | 1 | PNG/JPG/WebP/TXT/HTML/CSV > PDF |
| T035 | PNG to PDF | `png-to-pdf` | L | 1 | PNG/JPG/WebP/TXT/HTML/CSV > PDF |
| T036 | WebP to PDF | `webp-to-pdf` | L | 1 | PNG/JPG/WebP/TXT/HTML/CSV > PDF |
| T037 | Text to PDF | `text-to-pdf` | L | 1 | PNG/JPG/WebP/TXT/HTML/CSV > PDF |
| T038 | CSV to PDF | `csv-to-pdf` | L | 1 | PNG/JPG/WebP/TXT/HTML/CSV > PDF |
| T039 | Markdown to PDF | `markdown-to-pdf` | L | 1 | PNG/JPG/WebP/TXT/HTML/CSV > PDF |
| T040 | HTML to PDF | `html-to-pdf` | L | 1 | PNG/JPG/WebP/TXT/HTML/CSV > PDF |
| T041 | PDF to Word | `pdf-to-word` | H | 3 | PDF/DOCX/XLSX/PPTX/ODT/EPUB > target format |
| T042 | PDF to Excel | `pdf-to-excel` | H | 3 | PDF/DOCX/XLSX/PPTX/ODT/EPUB > target format |
| T043 | PDF to PowerPoint | `pdf-to-powerpoint` | H | 3 | PDF/DOCX/XLSX/PPTX/ODT/EPUB > target format |
| T044 | PDF to HTML | `pdf-to-html` | H | 3 | PDF/DOCX/XLSX/PPTX/ODT/EPUB > target format |
| T045 | Word to PDF | `word-to-pdf` | H | 3 | PDF/DOCX/XLSX/PPTX/ODT/EPUB > target format |
| T046 | Excel to PDF | `excel-to-pdf` | H | 3 | PDF/DOCX/XLSX/PPTX/ODT/EPUB > target format |
| T047 | PowerPoint to PDF | `powerpoint-to-pdf` | H | 3 | PDF/DOCX/XLSX/PPTX/ODT/EPUB > target format |
| T048 | ODT to PDF | `odt-to-pdf` | H | 3 | PDF/DOCX/XLSX/PPTX/ODT/EPUB > target format |
| T049 | EPUB to PDF | `epub-to-pdf` | H | 3 | PDF/DOCX/XLSX/PPTX/ODT/EPUB > target format |
| T050 | PDF to EPUB | `pdf-to-epub` | H | 3 | PDF/DOCX/XLSX/PPTX/ODT/EPUB > target format |

## Image Conversion (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T051 | JPG to PNG | `jpg-to-png` | L | 1 | Image > target image format |
| T052 | PNG to JPG | `png-to-jpg` | L | 1 | Image > target image format |
| T053 | JPG to WebP | `jpg-to-webp` | L | 1 | Image > target image format |
| T054 | PNG to WebP | `png-to-webp` | L | 1 | Image > target image format |
| T055 | WebP to JPG | `webp-to-jpg` | L | 1 | Image > target image format |
| T056 | WebP to PNG | `webp-to-png` | L | 1 | Image > target image format |
| T057 | HEIC to JPG | `heic-to-jpg` | L | 1 | Image > target image format |
| T058 | HEIC to PNG | `heic-to-png` | L | 1 | Image > target image format |
| T059 | AVIF to JPG | `avif-to-jpg` | L | 1 | Image > target image format |
| T060 | AVIF to PNG | `avif-to-png` | L | 1 | Image > target image format |
| T061 | JPG to AVIF | `jpg-to-avif` | L | 1 | Image > target image format |
| T062 | PNG to AVIF | `png-to-avif` | L | 1 | Image > target image format |
| T063 | BMP to PNG | `bmp-to-png` | L | 1 | Image > target image format |
| T064 | TIFF to PNG | `tiff-to-png` | L | 1 | Image > target image format |
| T065 | GIF to PNG | `gif-to-png` | L | 1 | Image > target image format |
| T066 | SVG to PNG | `svg-to-png` | L | 1 | Image > target image format |
| T067 | SVG to JPG | `svg-to-jpg` | L | 1 | Image > target image format |
| T068 | SVG to WebP | `svg-to-webp` | L | 1 | Image > target image format |
| T069 | ICO to PNG | `ico-to-png` | L | 1 | Image > target image format |
| T070 | PNG to ICO | `png-to-ico` | L | 1 | Image > target image format |
| T071 | Image to Base64 | `image-to-base64` | L | 1 | Image > target image format |
| T072 | Base64 to image | `base64-to-image` | L | 1 | Image > target image format |
| T073 | Image to grayscale PNG | `image-to-grayscale-png` | L | 1 | Image > target image format |
| T074 | Batch image converter | `batch-image-converter` | L | 1 | Image > target image format |
| T075 | Animated GIF to WebP | `animated-gif-to-webp` | L | 1 | Image > target image format |

## Image Editing (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T076 | Resize image | `resize-image` | L | 1 | Image > image |
| T077 | Crop image | `crop-image` | L | 1 | Image > image |
| T078 | Rotate image | `rotate-image` | L | 1 | Image > image |
| T079 | Flip image | `flip-image` | L | 1 | Image > image |
| T080 | Compress JPG | `compress-jpg` | L | 1 | Image > image |
| T081 | Compress PNG | `compress-png` | L | 1 | Image > image |
| T082 | Compress WebP | `compress-webp` | L | 1 | Image > image |
| T083 | Add image watermark | `add-image-watermark` | L | 1 | Image > image |
| T084 | Add text to image | `add-text-to-image` | L | 1 | Image > image |
| T085 | Blur image | `blur-image` | L | 1 | Image > image |
| T086 | Pixelate image | `pixelate-image` | L | 1 | Image > image |
| T087 | Adjust brightness | `adjust-brightness` | L | 1 | Image > image |
| T088 | Adjust contrast | `adjust-contrast` | L | 1 | Image > image |
| T089 | Adjust saturation | `adjust-saturation` | L | 1 | Image > image |
| T090 | Convert image to grayscale | `convert-image-to-grayscale` | L | 1 | Image > image |
| T091 | Invert image colors | `invert-image-colors` | L | 1 | Image > image |
| T092 | Remove EXIF metadata | `remove-exif-metadata` | L | 1 | Image > image |
| T093 | View EXIF metadata | `view-exif-metadata` | L | 1 | Image > image |
| T094 | Image collage maker | `image-collage-maker` | L | 1 | Image > image |
| T095 | Image border maker | `image-border-maker` | L | 1 | Image > image |
| T096 | Round image corners | `round-image-corners` | L | 1 | Image > image |
| T097 | Image color picker | `image-color-picker` | L | 1 | Image > image |
| T098 | Remove image background | `remove-image-background` | H | 3 | Image > image |
| T099 | Upscale image | `upscale-image` | H | 3 | Image > image |
| T100 | Restore old photo | `restore-old-photo` | H | 3 | Image > image |

## Archive & Files (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T101 | Create ZIP | `create-zip` | L | 1 | Files/archive > files/archive/report |
| T102 | Extract ZIP | `extract-zip` | L | 1 | Files/archive > files/archive/report |
| T103 | Create TAR | `create-tar` | L | 1 | Files/archive > files/archive/report |
| T104 | Extract TAR | `extract-tar` | L | 1 | Files/archive > files/archive/report |
| T105 | Create GZIP | `create-gzip` | L | 1 | Files/archive > files/archive/report |
| T106 | Extract GZIP | `extract-gzip` | L | 1 | Files/archive > files/archive/report |
| T107 | Create TAR.GZ | `create-tar-gz` | L | 1 | Files/archive > files/archive/report |
| T108 | Extract TAR.GZ | `extract-tar-gz` | L | 1 | Files/archive > files/archive/report |
| T109 | Extract 7Z | `extract-7z` | L | 1 | Files/archive > files/archive/report |
| T110 | Extract RAR | `extract-rar` | L | 1 | Files/archive > files/archive/report |
| T111 | Create 7Z | `create-7z` | L | 1 | Files/archive > files/archive/report |
| T112 | Create encrypted ZIP | `create-encrypted-zip` | L | 1 | Files/archive > files/archive/report |
| T113 | Extract encrypted ZIP with password | `extract-encrypted-zip-with-password` | L | 1 | Files/archive > files/archive/report |
| T114 | ZIP to TAR | `zip-to-tar` | L | 1 | Files/archive > files/archive/report |
| T115 | TAR to ZIP | `tar-to-zip` | L | 1 | Files/archive > files/archive/report |
| T116 | Split binary file | `split-binary-file` | L | 1 | Files/archive > files/archive/report |
| T117 | Join binary file chunks | `join-binary-file-chunks` | L | 1 | Files/archive > files/archive/report |
| T118 | Bulk rename files | `bulk-rename-files` | L | 1 | Files/archive > files/archive/report |
| T119 | Detect file type | `detect-file-type` | L | 1 | Files/archive > files/archive/report |
| T120 | File size analyzer | `file-size-analyzer` | L | 1 | Files/archive > files/archive/report |
| T121 | File SHA-256 checksum | `file-sha-256-checksum` | L | 1 | Files/archive > files/archive/report |
| T122 | Verify file checksum | `verify-file-checksum` | L | 1 | Files/archive > files/archive/report |
| T123 | Compare binary files | `compare-binary-files` | L | 1 | Files/archive > files/archive/report |
| T124 | Find duplicate files | `find-duplicate-files` | L | 1 | Files/archive > files/archive/report |
| T125 | Inspect archive contents | `inspect-archive-contents` | L | 1 | Files/archive > files/archive/report |

## Video (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T126 | MOV to MP4 | `mov-to-mp4` | H | 3 | Video/audio/subtitles > video/audio/image |
| T127 | AVI to MP4 | `avi-to-mp4` | H | 3 | Video/audio/subtitles > video/audio/image |
| T128 | MKV to MP4 | `mkv-to-mp4` | H | 3 | Video/audio/subtitles > video/audio/image |
| T129 | WebM to MP4 | `webm-to-mp4` | H | 3 | Video/audio/subtitles > video/audio/image |
| T130 | MP4 to WebM | `mp4-to-webm` | H | 3 | Video/audio/subtitles > video/audio/image |
| T131 | MP4 to MOV | `mp4-to-mov` | H | 3 | Video/audio/subtitles > video/audio/image |
| T132 | MP4 to AVI | `mp4-to-avi` | H | 3 | Video/audio/subtitles > video/audio/image |
| T133 | MP4 to MKV | `mp4-to-mkv` | H | 3 | Video/audio/subtitles > video/audio/image |
| T134 | Compress video | `compress-video` | H | 3 | Video/audio/subtitles > video/audio/image |
| T135 | Trim video | `trim-video` | H | 3 | Video/audio/subtitles > video/audio/image |
| T136 | Merge videos | `merge-videos` | H | 3 | Video/audio/subtitles > video/audio/image |
| T137 | Crop video | `crop-video` | H | 3 | Video/audio/subtitles > video/audio/image |
| T138 | Rotate video | `rotate-video` | H | 3 | Video/audio/subtitles > video/audio/image |
| T139 | Flip video | `flip-video` | H | 3 | Video/audio/subtitles > video/audio/image |
| T140 | Resize video | `resize-video` | H | 3 | Video/audio/subtitles > video/audio/image |
| T141 | Change video frame rate | `change-video-frame-rate` | H | 3 | Video/audio/subtitles > video/audio/image |
| T142 | Change video speed | `change-video-speed` | H | 3 | Video/audio/subtitles > video/audio/image |
| T143 | Mute video | `mute-video` | H | 3 | Video/audio/subtitles > video/audio/image |
| T144 | Extract audio from video | `extract-audio-from-video` | H | 3 | Video/audio/subtitles > video/audio/image |
| T145 | Video to GIF | `video-to-gif` | H | 3 | Video/audio/subtitles > video/audio/image |
| T146 | Extract video frames | `extract-video-frames` | H | 3 | Video/audio/subtitles > video/audio/image |
| T147 | Add subtitles to video | `add-subtitles-to-video` | H | 3 | Video/audio/subtitles > video/audio/image |
| T148 | Add video watermark | `add-video-watermark` | H | 3 | Video/audio/subtitles > video/audio/image |
| T149 | Change video aspect ratio | `change-video-aspect-ratio` | H | 3 | Video/audio/subtitles > video/audio/image |
| T150 | Inspect video metadata | `inspect-video-metadata` | H | 3 | Video/audio/subtitles > video/audio/image |

## Audio (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T151 | WAV to MP3 | `wav-to-mp3` | H | 3 | Audio/video/text > audio/report |
| T152 | MP3 to WAV | `mp3-to-wav` | H | 3 | Audio/video/text > audio/report |
| T153 | FLAC to MP3 | `flac-to-mp3` | H | 3 | Audio/video/text > audio/report |
| T154 | MP3 to FLAC | `mp3-to-flac` | H | 3 | Audio/video/text > audio/report |
| T155 | AAC to MP3 | `aac-to-mp3` | H | 3 | Audio/video/text > audio/report |
| T156 | M4A to MP3 | `m4a-to-mp3` | H | 3 | Audio/video/text > audio/report |
| T157 | OGG to MP3 | `ogg-to-mp3` | H | 3 | Audio/video/text > audio/report |
| T158 | MP3 to OGG | `mp3-to-ogg` | H | 3 | Audio/video/text > audio/report |
| T159 | WAV to FLAC | `wav-to-flac` | H | 3 | Audio/video/text > audio/report |
| T160 | Compress audio | `compress-audio` | H | 3 | Audio/video/text > audio/report |
| T161 | Trim audio | `trim-audio` | H | 3 | Audio/video/text > audio/report |
| T162 | Merge audio | `merge-audio` | H | 3 | Audio/video/text > audio/report |
| T163 | Normalize volume | `normalize-volume` | H | 3 | Audio/video/text > audio/report |
| T164 | Adjust audio speed | `adjust-audio-speed` | H | 3 | Audio/video/text > audio/report |
| T165 | Adjust audio pitch | `adjust-audio-pitch` | H | 3 | Audio/video/text > audio/report |
| T166 | Fade audio in and out | `fade-audio-in-and-out` | H | 3 | Audio/video/text > audio/report |
| T167 | Reverse audio | `reverse-audio` | H | 3 | Audio/video/text > audio/report |
| T168 | Remove audio silence | `remove-audio-silence` | H | 3 | Audio/video/text > audio/report |
| T169 | Convert stereo to mono | `convert-stereo-to-mono` | H | 3 | Audio/video/text > audio/report |
| T170 | Change audio sample rate | `change-audio-sample-rate` | H | 3 | Audio/video/text > audio/report |
| T171 | Generate test tone | `generate-test-tone` | H | 3 | Audio/video/text > audio/report |
| T172 | Audio waveform viewer | `audio-waveform-viewer` | H | 3 | Audio/video/text > audio/report |
| T173 | Audio spectrum viewer | `audio-spectrum-viewer` | H | 3 | Audio/video/text > audio/report |
| T174 | Edit audio metadata | `edit-audio-metadata` | H | 3 | Audio/video/text > audio/report |
| T175 | Record microphone audio | `record-microphone-audio` | H | 3 | Audio/video/text > audio/report |

## Office & Documents (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T176 | DOC to DOCX | `doc-to-docx` | H | 3 | Office/ebook/document > target format |
| T177 | DOCX to ODT | `docx-to-odt` | H | 3 | Office/ebook/document > target format |
| T178 | ODT to DOCX | `odt-to-docx` | H | 3 | Office/ebook/document > target format |
| T179 | DOCX to TXT | `docx-to-txt` | H | 3 | Office/ebook/document > target format |
| T180 | RTF to DOCX | `rtf-to-docx` | H | 3 | Office/ebook/document > target format |
| T181 | TXT to DOCX | `txt-to-docx` | H | 3 | Office/ebook/document > target format |
| T182 | HTML to DOCX | `html-to-docx` | H | 3 | Office/ebook/document > target format |
| T183 | DOCX to HTML | `docx-to-html` | H | 3 | Office/ebook/document > target format |
| T184 | XLS to XLSX | `xls-to-xlsx` | H | 3 | Office/ebook/document > target format |
| T185 | XLSX to XLS | `xlsx-to-xls` | H | 3 | Office/ebook/document > target format |
| T186 | XLSX to ODS | `xlsx-to-ods` | H | 3 | Office/ebook/document > target format |
| T187 | ODS to XLSX | `ods-to-xlsx` | H | 3 | Office/ebook/document > target format |
| T188 | PPT to PPTX | `ppt-to-pptx` | H | 3 | Office/ebook/document > target format |
| T189 | PPTX to ODP | `pptx-to-odp` | H | 3 | Office/ebook/document > target format |
| T190 | ODP to PPTX | `odp-to-pptx` | H | 3 | Office/ebook/document > target format |
| T191 | PPTX to PNG | `pptx-to-png` | H | 3 | Office/ebook/document > target format |
| T192 | EPUB to TXT | `epub-to-txt` | H | 3 | Office/ebook/document > target format |
| T193 | EPUB to HTML | `epub-to-html` | H | 3 | Office/ebook/document > target format |
| T194 | MOBI to EPUB | `mobi-to-epub` | H | 3 | Office/ebook/document > target format |
| T195 | FB2 to EPUB | `fb2-to-epub` | H | 3 | Office/ebook/document > target format |
| T196 | DOCX visual editor | `docx-visual-editor` | H | 3 | Office/ebook/document > target format |
| T197 | Spreadsheet editor | `spreadsheet-editor` | H | 3 | Office/ebook/document > target format |
| T198 | Presentation editor | `presentation-editor` | H | 3 | Office/ebook/document > target format |
| T199 | Compare DOCX documents | `compare-docx-documents` | H | 3 | Office/ebook/document > target format |
| T200 | Extract DOCX images | `extract-docx-images` | H | 3 | Office/ebook/document > target format |

## Text (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T201 | Word counter | `word-counter` | L | 1 | Text > text/report |
| T202 | Character counter | `character-counter` | L | 1 | Text > text/report |
| T203 | Sentence counter | `sentence-counter` | L | 1 | Text > text/report |
| T204 | Paragraph counter | `paragraph-counter` | L | 1 | Text > text/report |
| T205 | Reading time estimator | `reading-time-estimator` | L | 1 | Text > text/report |
| T206 | Uppercase converter | `uppercase-converter` | L | 1 | Text > text/report |
| T207 | Lowercase converter | `lowercase-converter` | L | 1 | Text > text/report |
| T208 | Title case converter | `title-case-converter` | L | 1 | Text > text/report |
| T209 | Sentence case converter | `sentence-case-converter` | L | 1 | Text > text/report |
| T210 | Remove duplicate lines | `remove-duplicate-lines` | L | 1 | Text > text/report |
| T211 | Sort lines alphabetically | `sort-lines-alphabetically` | L | 1 | Text > text/report |
| T212 | Reverse lines | `reverse-lines` | L | 1 | Text > text/report |
| T213 | Shuffle lines | `shuffle-lines` | L | 1 | Text > text/report |
| T214 | Remove empty lines | `remove-empty-lines` | L | 1 | Text > text/report |
| T215 | Normalize whitespace | `normalize-whitespace` | L | 1 | Text > text/report |
| T216 | Find and replace text | `find-and-replace-text` | L | 1 | Text > text/report |
| T217 | Text diff | `text-diff` | L | 1 | Text > text/report |
| T218 | Extract email addresses | `extract-email-addresses` | L | 1 | Text > text/report |
| T219 | Extract URLs | `extract-urls` | L | 1 | Text > text/report |
| T220 | Extract phone number candidates | `extract-phone-number-candidates` | L | 1 | Text > text/report |
| T221 | Remove HTML tags | `remove-html-tags` | L | 1 | Text > text/report |
| T222 | Strip accents | `strip-accents` | L | 1 | Text > text/report |
| T223 | Unicode normalizer | `unicode-normalizer` | L | 1 | Text > text/report |
| T224 | Lorem ipsum generator | `lorem-ipsum-generator` | L | 1 | Text > text/report |
| T225 | Text line numbering | `text-line-numbering` | L | 1 | Text > text/report |

## Developer (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T226 | JSON formatter | `json-formatter` | L | 2 | Code/text > code/text/report |
| T227 | JSON validator | `json-validator` | L | 2 | Code/text > code/text/report |
| T228 | JSON minifier | `json-minifier` | L | 2 | Code/text > code/text/report |
| T229 | XML formatter | `xml-formatter` | L | 2 | Code/text > code/text/report |
| T230 | XML validator | `xml-validator` | L | 2 | Code/text > code/text/report |
| T231 | YAML formatter | `yaml-formatter` | L | 2 | Code/text > code/text/report |
| T232 | YAML validator | `yaml-validator` | L | 2 | Code/text > code/text/report |
| T233 | JSON to YAML | `json-to-yaml` | L | 2 | Code/text > code/text/report |
| T234 | YAML to JSON | `yaml-to-json` | L | 2 | Code/text > code/text/report |
| T235 | JSON to XML | `json-to-xml` | L | 2 | Code/text > code/text/report |
| T236 | XML to JSON | `xml-to-json` | L | 2 | Code/text > code/text/report |
| T237 | HTML formatter | `html-formatter` | L | 2 | Code/text > code/text/report |
| T238 | CSS formatter | `css-formatter` | L | 2 | Code/text > code/text/report |
| T239 | JavaScript formatter | `javascript-formatter` | L | 2 | Code/text > code/text/report |
| T240 | SQL formatter | `sql-formatter` | L | 2 | Code/text > code/text/report |
| T241 | HTML minifier | `html-minifier` | L | 2 | Code/text > code/text/report |
| T242 | CSS minifier | `css-minifier` | L | 2 | Code/text > code/text/report |
| T243 | JavaScript minifier | `javascript-minifier` | L | 2 | Code/text > code/text/report |
| T244 | Regex tester | `regex-tester` | L | 2 | Code/text > code/text/report |
| T245 | UUID generator | `uuid-generator` | L | 2 | Code/text > code/text/report |
| T246 | Cron expression builder | `cron-expression-builder` | L | 2 | Code/text > code/text/report |
| T247 | Unix timestamp converter | `unix-timestamp-converter` | L | 2 | Code/text > code/text/report |
| T248 | Markdown preview | `markdown-preview` | L | 2 | Code/text > code/text/report |
| T249 | Sandboxed HTML preview | `sandboxed-html-preview` | L | 2 | Code/text > code/text/report |
| T250 | Code diff | `code-diff` | L | 2 | Code/text > code/text/report |

## Data & Spreadsheet (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T251 | CSV to JSON | `csv-to-json` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T252 | JSON to CSV | `json-to-csv` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T253 | CSV to XLSX | `csv-to-xlsx` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T254 | XLSX to CSV | `xlsx-to-csv` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T255 | TSV to CSV | `tsv-to-csv` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T256 | CSV to TSV | `csv-to-tsv` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T257 | CSV delimiter converter | `csv-delimiter-converter` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T258 | CSV column selector | `csv-column-selector` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T259 | CSV row filter | `csv-row-filter` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T260 | CSV deduplicator | `csv-deduplicator` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T261 | CSV sorter | `csv-sorter` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T262 | CSV transpose | `csv-transpose` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T263 | CSV merge | `csv-merge` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T264 | CSV split | `csv-split` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T265 | CSV header editor | `csv-header-editor` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T266 | CSV missing value report | `csv-missing-value-report` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T267 | CSV data profiler | `csv-data-profiler` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T268 | CSV pivot table | `csv-pivot-table` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T269 | CSV to HTML table | `csv-to-html-table` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T270 | HTML table to CSV | `html-table-to-csv` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T271 | JSON to table viewer | `json-to-table-viewer` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T272 | Flatten nested JSON | `flatten-nested-json` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T273 | Generate sample CSV | `generate-sample-csv` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T274 | Generate sample JSON | `generate-sample-json` | L | 2 | CSV/TSV/JSON/XLSX > data/report |
| T275 | Chart from CSV | `chart-from-csv` | L | 2 | CSV/TSV/JSON/XLSX > data/report |

## Math & Units (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T276 | Scientific calculator | `scientific-calculator` | L | 2 | Numbers/units > calculation |
| T277 | Percentage calculator | `percentage-calculator` | L | 2 | Numbers/units > calculation |
| T278 | Percentage change calculator | `percentage-change-calculator` | L | 2 | Numbers/units > calculation |
| T279 | Fraction calculator | `fraction-calculator` | L | 2 | Numbers/units > calculation |
| T280 | Ratio calculator | `ratio-calculator` | L | 2 | Numbers/units > calculation |
| T281 | GCD calculator | `gcd-calculator` | L | 2 | Numbers/units > calculation |
| T282 | LCM calculator | `lcm-calculator` | L | 2 | Numbers/units > calculation |
| T283 | Prime number checker | `prime-number-checker` | L | 2 | Numbers/units > calculation |
| T284 | Prime factorization | `prime-factorization` | L | 2 | Numbers/units > calculation |
| T285 | Quadratic equation solver | `quadratic-equation-solver` | L | 2 | Numbers/units > calculation |
| T286 | Matrix calculator | `matrix-calculator` | L | 2 | Numbers/units > calculation |
| T287 | Statistics calculator | `statistics-calculator` | L | 2 | Numbers/units > calculation |
| T288 | Standard deviation calculator | `standard-deviation-calculator` | L | 2 | Numbers/units > calculation |
| T289 | Probability combination calculator | `probability-combination-calculator` | L | 2 | Numbers/units > calculation |
| T290 | Length converter | `length-converter` | L | 2 | Numbers/units > calculation |
| T291 | Area converter | `area-converter` | L | 2 | Numbers/units > calculation |
| T292 | Volume converter | `volume-converter` | L | 2 | Numbers/units > calculation |
| T293 | Mass converter | `mass-converter` | L | 2 | Numbers/units > calculation |
| T294 | Temperature converter | `temperature-converter` | L | 2 | Numbers/units > calculation |
| T295 | Speed converter | `speed-converter` | L | 2 | Numbers/units > calculation |
| T296 | Pressure converter | `pressure-converter` | L | 2 | Numbers/units > calculation |
| T297 | Energy converter | `energy-converter` | L | 2 | Numbers/units > calculation |
| T298 | Power converter | `power-converter` | L | 2 | Numbers/units > calculation |
| T299 | Angle converter | `angle-converter` | L | 2 | Numbers/units > calculation |
| T300 | Digital storage converter | `digital-storage-converter` | L | 2 | Numbers/units > calculation |

## Daily & Finance (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T301 | Age calculator | `age-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T302 | Date difference calculator | `date-difference-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T303 | Add days to date | `add-days-to-date` | L | 2 | Numbers/dates/text > calculation/report |
| T304 | Business days calculator | `business-days-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T305 | Time zone converter | `time-zone-converter` | L | 2 | Numbers/dates/text > calculation/report |
| T306 | Countdown timer | `countdown-timer` | L | 2 | Numbers/dates/text > calculation/report |
| T307 | Stopwatch | `stopwatch` | L | 2 | Numbers/dates/text > calculation/report |
| T308 | Pomodoro timer | `pomodoro-timer` | L | 2 | Numbers/dates/text > calculation/report |
| T309 | Tip calculator | `tip-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T310 | Bill splitter | `bill-splitter` | L | 2 | Numbers/dates/text > calculation/report |
| T311 | Discount calculator | `discount-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T312 | VAT calculator | `vat-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T313 | Sales tax calculator | `sales-tax-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T314 | Loan payment calculator | `loan-payment-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T315 | Compound interest calculator | `compound-interest-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T316 | Savings goal calculator | `savings-goal-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T317 | Inflation scenario calculator | `inflation-scenario-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T318 | Hourly to annual salary calculator | `hourly-to-annual-salary-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T319 | Fuel cost calculator | `fuel-cost-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T320 | Trip cost splitter | `trip-cost-splitter` | L | 2 | Numbers/dates/text > calculation/report |
| T321 | Unit price comparison | `unit-price-comparison` | L | 2 | Numbers/dates/text > calculation/report |
| T322 | Download time calculator | `download-time-calculator` | L | 2 | Numbers/dates/text > calculation/report |
| T323 | Cooking portion scaler | `cooking-portion-scaler` | L | 2 | Numbers/dates/text > calculation/report |
| T324 | Recipe unit converter | `recipe-unit-converter` | L | 2 | Numbers/dates/text > calculation/report |
| T325 | Calendar event generator | `calendar-event-generator` | L | 2 | Numbers/dates/text > calculation/report |

## QR & Generators (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T326 | QR code generator | `qr-code-generator` | L | 1 | Text/parameters > image/text/file |
| T327 | QR code reader | `qr-code-reader` | L | 1 | Text/parameters > image/text/file |
| T328 | Wi-Fi QR generator | `wi-fi-qr-generator` | L | 1 | Text/parameters > image/text/file |
| T329 | vCard QR generator | `vcard-qr-generator` | L | 1 | Text/parameters > image/text/file |
| T330 | Email QR generator | `email-qr-generator` | L | 1 | Text/parameters > image/text/file |
| T331 | SMS QR generator | `sms-qr-generator` | L | 1 | Text/parameters > image/text/file |
| T332 | Phone QR generator | `phone-qr-generator` | L | 1 | Text/parameters > image/text/file |
| T333 | Calendar QR generator | `calendar-qr-generator` | L | 1 | Text/parameters > image/text/file |
| T334 | EAN-13 barcode generator | `ean-13-barcode-generator` | L | 1 | Text/parameters > image/text/file |
| T335 | Code 128 barcode generator | `code-128-barcode-generator` | L | 1 | Text/parameters > image/text/file |
| T336 | UPC-A barcode generator | `upc-a-barcode-generator` | L | 1 | Text/parameters > image/text/file |
| T337 | Barcode reader | `barcode-reader` | L | 1 | Text/parameters > image/text/file |
| T338 | Random number generator | `random-number-generator` | L | 1 | Text/parameters > image/text/file |
| T339 | Random name picker | `random-name-picker` | L | 1 | Text/parameters > image/text/file |
| T340 | Random team generator | `random-team-generator` | L | 1 | Text/parameters > image/text/file |
| T341 | Random list shuffler | `random-list-shuffler` | L | 1 | Text/parameters > image/text/file |
| T342 | Dice roller | `dice-roller` | L | 1 | Text/parameters > image/text/file |
| T343 | Coin flip simulator | `coin-flip-simulator` | L | 1 | Text/parameters > image/text/file |
| T344 | Spin wheel picker | `spin-wheel-picker` | L | 1 | Text/parameters > image/text/file |
| T345 | Password generator | `password-generator` | L | 1 | Text/parameters > image/text/file |
| T346 | Passphrase generator | `passphrase-generator` | L | 1 | Text/parameters > image/text/file |
| T347 | Placeholder image generator | `placeholder-image-generator` | L | 1 | Text/parameters > image/text/file |
| T348 | Dummy text generator | `dummy-text-generator` | L | 1 | Text/parameters > image/text/file |
| T349 | Email signature generator | `email-signature-generator` | L | 1 | Text/parameters > image/text/file |
| T350 | vCard file generator | `vcard-file-generator` | L | 1 | Text/parameters > image/text/file |

## Design & Web (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T351 | HEX to RGB | `hex-to-rgb` | L | 2 | Color/image/text > code/image/report |
| T352 | RGB to HEX | `rgb-to-hex` | L | 2 | Color/image/text > code/image/report |
| T353 | RGB to HSL | `rgb-to-hsl` | L | 2 | Color/image/text > code/image/report |
| T354 | HSL to RGB | `hsl-to-rgb` | L | 2 | Color/image/text > code/image/report |
| T355 | CMYK approximation converter | `cmyk-approximation-converter` | L | 2 | Color/image/text > code/image/report |
| T356 | Color palette generator | `color-palette-generator` | L | 2 | Color/image/text > code/image/report |
| T357 | Color contrast checker | `color-contrast-checker` | L | 2 | Color/image/text > code/image/report |
| T358 | Color gradient generator | `color-gradient-generator` | L | 2 | Color/image/text > code/image/report |
| T359 | CSS box shadow generator | `css-box-shadow-generator` | L | 2 | Color/image/text > code/image/report |
| T360 | CSS border radius generator | `css-border-radius-generator` | L | 2 | Color/image/text > code/image/report |
| T361 | CSS flexbox playground | `css-flexbox-playground` | L | 2 | Color/image/text > code/image/report |
| T362 | CSS grid playground | `css-grid-playground` | L | 2 | Color/image/text > code/image/report |
| T363 | CSS clip path generator | `css-clip-path-generator` | L | 2 | Color/image/text > code/image/report |
| T364 | CSS transform playground | `css-transform-playground` | L | 2 | Color/image/text > code/image/report |
| T365 | SVG optimizer | `svg-optimizer` | L | 2 | Color/image/text > code/image/report |
| T366 | SVG path preview | `svg-path-preview` | L | 2 | Color/image/text > code/image/report |
| T367 | Favicon generator | `favicon-generator` | L | 2 | Color/image/text > code/image/report |
| T368 | Social media image resizer | `social-media-image-resizer` | L | 2 | Color/image/text > code/image/report |
| T369 | Open Graph image maker | `open-graph-image-maker` | L | 2 | Color/image/text > code/image/report |
| T370 | Aspect ratio calculator | `aspect-ratio-calculator` | L | 2 | Color/image/text > code/image/report |
| T371 | Pixel to REM converter | `pixel-to-rem-converter` | L | 2 | Color/image/text > code/image/report |
| T372 | Typography scale generator | `typography-scale-generator` | L | 2 | Color/image/text > code/image/report |
| T373 | Color blindness simulator | `color-blindness-simulator` | L | 2 | Color/image/text > code/image/report |
| T374 | Image dominant colors | `image-dominant-colors` | L | 2 | Color/image/text > code/image/report |
| T375 | CSS color name finder | `css-color-name-finder` | L | 2 | Color/image/text > code/image/report |

## Security & Privacy (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T376 | Base64 encoder | `base64-encoder` | L | 2 | Text/file > encrypted data/report |
| T377 | Base64 decoder | `base64-decoder` | L | 2 | Text/file > encrypted data/report |
| T378 | URL encoder | `url-encoder` | L | 2 | Text/file > encrypted data/report |
| T379 | URL decoder | `url-decoder` | L | 2 | Text/file > encrypted data/report |
| T380 | HTML entity encoder | `html-entity-encoder` | L | 2 | Text/file > encrypted data/report |
| T381 | HTML entity decoder | `html-entity-decoder` | L | 2 | Text/file > encrypted data/report |
| T382 | SHA-256 text hash | `sha-256-text-hash` | L | 2 | Text/file > encrypted data/report |
| T383 | SHA-512 text hash | `sha-512-text-hash` | L | 2 | Text/file > encrypted data/report |
| T384 | SHA-1 legacy checksum | `sha-1-legacy-checksum` | L | 2 | Text/file > encrypted data/report |
| T385 | MD5 legacy checksum | `md5-legacy-checksum` | L | 2 | Text/file > encrypted data/report |
| T386 | HMAC generator | `hmac-generator` | L | 2 | Text/file > encrypted data/report |
| T387 | HMAC verifier | `hmac-verifier` | L | 2 | Text/file > encrypted data/report |
| T388 | AES-GCM file encryptor | `aes-gcm-file-encryptor` | L | 2 | Text/file > encrypted data/report |
| T389 | AES-GCM file decryptor | `aes-gcm-file-decryptor` | L | 2 | Text/file > encrypted data/report |
| T390 | JWT inspector | `jwt-inspector` | L | 2 | Text/file > encrypted data/report |
| T391 | JWT signature verifier | `jwt-signature-verifier` | L | 2 | Text/file > encrypted data/report |
| T392 | Password strength estimator | `password-strength-estimator` | L | 2 | Text/file > encrypted data/report |
| T393 | Password entropy estimator | `password-entropy-estimator` | L | 2 | Text/file > encrypted data/report |
| T394 | CSP header builder | `csp-header-builder` | L | 2 | Text/file > encrypted data/report |
| T395 | Permissions Policy builder | `permissions-policy-builder` | L | 2 | Text/file > encrypted data/report |
| T396 | Remove image location metadata | `remove-image-location-metadata` | L | 2 | Text/file > encrypted data/report |
| T397 | Remove document metadata | `remove-document-metadata` | L | 2 | Text/file > encrypted data/report |
| T398 | Mask email addresses | `mask-email-addresses` | L | 2 | Text/file > encrypted data/report |
| T399 | Mask phone numbers | `mask-phone-numbers` | L | 2 | Text/file > encrypted data/report |
| T400 | Inspect URL tracking parameters | `inspect-url-tracking-parameters` | L | 2 | Text/file > encrypted data/report |

## Internet & Network (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T401 | URL parser | `url-parser` | L | 2 | URL/IP/text > report/text |
| T402 | URL query builder | `url-query-builder` | L | 2 | URL/IP/text > report/text |
| T403 | UTM link builder | `utm-link-builder` | L | 2 | URL/IP/text > report/text |
| T404 | Remove UTM parameters | `remove-utm-parameters` | L | 2 | URL/IP/text > report/text |
| T405 | IPv4 subnet calculator | `ipv4-subnet-calculator` | L | 2 | URL/IP/text > report/text |
| T406 | IPv6 subnet calculator | `ipv6-subnet-calculator` | L | 2 | URL/IP/text > report/text |
| T407 | CIDR range calculator | `cidr-range-calculator` | L | 2 | URL/IP/text > report/text |
| T408 | IP address validator | `ip-address-validator` | L | 2 | URL/IP/text > report/text |
| T409 | MAC address validator | `mac-address-validator` | L | 2 | URL/IP/text > report/text |
| T410 | URL slug generator | `url-slug-generator` | L | 2 | URL/IP/text > report/text |
| T411 | Robots.txt generator | `robots-txt-generator` | L | 2 | URL/IP/text > report/text |
| T412 | Sitemap XML generator | `sitemap-xml-generator` | L | 2 | URL/IP/text > report/text |
| T413 | HTTP status code reference | `http-status-code-reference` | L | 2 | URL/IP/text > report/text |
| T414 | MIME type reference | `mime-type-reference` | L | 2 | URL/IP/text > report/text |
| T415 | User agent parser | `user-agent-parser` | L | 2 | URL/IP/text > report/text |
| T416 | HTTP header formatter | `http-header-formatter` | L | 2 | URL/IP/text > report/text |
| T417 | Cookie attribute inspector | `cookie-attribute-inspector` | L | 2 | URL/IP/text > report/text |
| T418 | HTML meta tag generator | `html-meta-tag-generator` | L | 2 | URL/IP/text > report/text |
| T419 | Canonical URL builder | `canonical-url-builder` | L | 2 | URL/IP/text > report/text |
| T420 | Hreflang tag generator | `hreflang-tag-generator` | L | 2 | URL/IP/text > report/text |
| T421 | DNS record lookup | `dns-record-lookup` | S | 4 | Public URL/domain > report |
| T422 | Public IP lookup | `public-ip-lookup` | S | 4 | Public URL/domain > report |
| T423 | RDAP domain lookup | `rdap-domain-lookup` | S | 4 | Public URL/domain > report |
| T424 | Public TLS certificate inspector | `public-tls-certificate-inspector` | S | 4 | Public URL/domain > report |
| T425 | Public HTTP header checker | `public-http-header-checker` | S | 4 | Public URL/domain > report |

## Student & Productivity (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T426 | GPA calculator | `gpa-calculator` | L | 2 | Text/parameters > document/report |
| T427 | Weighted grade calculator | `weighted-grade-calculator` | L | 2 | Text/parameters > document/report |
| T428 | Required final exam score calculator | `required-final-exam-score-calculator` | L | 2 | Text/parameters > document/report |
| T429 | Study schedule maker | `study-schedule-maker` | L | 2 | Text/parameters > document/report |
| T430 | Weekly planner | `weekly-planner` | L | 2 | Text/parameters > document/report |
| T431 | Daily task checklist | `daily-task-checklist` | L | 2 | Text/parameters > document/report |
| T432 | Habit tracker | `habit-tracker` | L | 2 | Text/parameters > document/report |
| T433 | Flashcard editor | `flashcard-editor` | L | 2 | Text/parameters > document/report |
| T434 | Flashcard quiz | `flashcard-quiz` | L | 2 | Text/parameters > document/report |
| T435 | Multiple choice quiz builder | `multiple-choice-quiz-builder` | L | 2 | Text/parameters > document/report |
| T436 | Citation formatter APA | `citation-formatter-apa` | L | 2 | Text/parameters > document/report |
| T437 | Citation formatter MLA | `citation-formatter-mla` | L | 2 | Text/parameters > document/report |
| T438 | Citation formatter Chicago | `citation-formatter-chicago` | L | 2 | Text/parameters > document/report |
| T439 | Bibliography sorter | `bibliography-sorter` | L | 2 | Text/parameters > document/report |
| T440 | Reading progress tracker | `reading-progress-tracker` | L | 2 | Text/parameters > document/report |
| T441 | Cornell notes template | `cornell-notes-template` | L | 2 | Text/parameters > document/report |
| T442 | Printable graph paper | `printable-graph-paper` | L | 2 | Text/parameters > document/report |
| T443 | Printable lined paper | `printable-lined-paper` | L | 2 | Text/parameters > document/report |
| T444 | Printable calendar | `printable-calendar` | L | 2 | Text/parameters > document/report |
| T445 | Meeting agenda maker | `meeting-agenda-maker` | L | 2 | Text/parameters > document/report |
| T446 | Decision matrix | `decision-matrix` | L | 2 | Text/parameters > document/report |
| T447 | Project timeline maker | `project-timeline-maker` | L | 2 | Text/parameters > document/report |
| T448 | Kanban board | `kanban-board` | L | 2 | Text/parameters > document/report |
| T449 | Resume template builder | `resume-template-builder` | L | 2 | Text/parameters > document/report |
| T450 | Invoice template builder | `invoice-template-builder` | L | 2 | Text/parameters > document/report |

## OCR & AI (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T451 | Image OCR | `image-ocr` | H | 4 | Image/PDF/audio/text > text/image/report |
| T452 | Scanned PDF OCR | `scanned-pdf-ocr` | H | 4 | Image/PDF/audio/text > text/image/report |
| T453 | Receipt field extraction | `receipt-field-extraction` | H | 4 | Image/PDF/audio/text > text/image/report |
| T454 | Table OCR | `table-ocr` | H | 4 | Image/PDF/audio/text > text/image/report |
| T455 | Handwriting recognition | `handwriting-recognition` | H | 4 | Image/PDF/audio/text > text/image/report |
| T456 | Speech to text | `speech-to-text` | H | 4 | Image/PDF/audio/text > text/image/report |
| T457 | Text to speech | `text-to-speech` | H | 4 | Image/PDF/audio/text > text/image/report |
| T458 | Automatic subtitle generator | `automatic-subtitle-generator` | H | 4 | Image/PDF/audio/text > text/image/report |
| T459 | Noise reduction | `noise-reduction` | H | 4 | Image/PDF/audio/text > text/image/report |
| T460 | Vocal isolation | `vocal-isolation` | H | 4 | Image/PDF/audio/text > text/image/report |
| T461 | PDF summarizer | `pdf-summarizer` | H | 4 | Image/PDF/audio/text > text/image/report |
| T462 | Document question answering | `document-question-answering` | H | 4 | Image/PDF/audio/text > text/image/report |
| T463 | Text summarizer | `text-summarizer` | H | 4 | Image/PDF/audio/text > text/image/report |
| T464 | Text rewriter | `text-rewriter` | H | 4 | Image/PDF/audio/text > text/image/report |
| T465 | Grammar checker | `grammar-checker` | H | 4 | Image/PDF/audio/text > text/image/report |
| T466 | Text translator | `text-translator` | H | 4 | Image/PDF/audio/text > text/image/report |
| T467 | Meeting notes generator | `meeting-notes-generator` | H | 4 | Image/PDF/audio/text > text/image/report |
| T468 | Flashcards from text | `flashcards-from-text` | H | 4 | Image/PDF/audio/text > text/image/report |
| T469 | Quiz from text | `quiz-from-text` | H | 4 | Image/PDF/audio/text > text/image/report |
| T470 | Image caption generator | `image-caption-generator` | H | 4 | Image/PDF/audio/text > text/image/report |
| T471 | Image alt text generator | `image-alt-text-generator` | H | 4 | Image/PDF/audio/text > text/image/report |
| T472 | Semantic tool search | `semantic-tool-search` | H | 4 | Image/PDF/audio/text > text/image/report |
| T473 | Document language detection | `document-language-detection` | H | 4 | Image/PDF/audio/text > text/image/report |
| T474 | Sensitive text detection | `sensitive-text-detection` | H | 4 | Image/PDF/audio/text > text/image/report |
| T475 | Document entity extraction | `document-entity-extraction` | H | 4 | Image/PDF/audio/text > text/image/report |

## 3D & Engineering (25)

| ID | Tool | URL slug | Mode | Phase | Format family |
|---:|---|---|---|---:|---|
| T476 | STL viewer | `stl-viewer` | L | 2 | Model/numbers > model/report |
| T477 | OBJ viewer | `obj-viewer` | L | 2 | Model/numbers > model/report |
| T478 | GLTF viewer | `gltf-viewer` | L | 2 | Model/numbers > model/report |
| T479 | GLB viewer | `glb-viewer` | L | 2 | Model/numbers > model/report |
| T480 | STL to OBJ | `stl-to-obj` | L | 2 | Model/numbers > model/report |
| T481 | OBJ to STL | `obj-to-stl` | L | 2 | Model/numbers > model/report |
| T482 | GLTF to GLB | `gltf-to-glb` | L | 2 | Model/numbers > model/report |
| T483 | GLB to GLTF | `glb-to-gltf` | L | 2 | Model/numbers > model/report |
| T484 | 3D model dimensions | `3d-model-dimensions` | L | 2 | Model/numbers > model/report |
| T485 | Mesh triangle counter | `mesh-triangle-counter` | L | 2 | Model/numbers > model/report |
| T486 | 3D bounding box calculator | `3d-bounding-box-calculator` | L | 2 | Model/numbers > model/report |
| T487 | 3D print material estimator | `3d-print-material-estimator` | L | 2 | Model/numbers > model/report |
| T488 | Scale model calculator | `scale-model-calculator` | L | 2 | Model/numbers > model/report |
| T489 | Ohms law calculator | `ohms-law-calculator` | L | 2 | Model/numbers > model/report |
| T490 | Electrical power calculator | `electrical-power-calculator` | L | 2 | Model/numbers > model/report |
| T491 | Resistor color code calculator | `resistor-color-code-calculator` | L | 2 | Model/numbers > model/report |
| T492 | Series resistor calculator | `series-resistor-calculator` | L | 2 | Model/numbers > model/report |
| T493 | Parallel resistor calculator | `parallel-resistor-calculator` | L | 2 | Model/numbers > model/report |
| T494 | Voltage divider calculator | `voltage-divider-calculator` | L | 2 | Model/numbers > model/report |
| T495 | LED resistor calculator | `led-resistor-calculator` | L | 2 | Model/numbers > model/report |
| T496 | Torque calculator | `torque-calculator` | L | 2 | Model/numbers > model/report |
| T497 | Gear ratio calculator | `gear-ratio-calculator` | L | 2 | Model/numbers > model/report |
| T498 | Density calculator | `density-calculator` | L | 2 | Model/numbers > model/report |
| T499 | Circle geometry calculator | `circle-geometry-calculator` | L | 2 | Model/numbers > model/report |
| T500 | Triangle geometry calculator | `triangle-geometry-calculator` | L | 2 | Model/numbers > model/report |
