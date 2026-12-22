"use client";

/**
 * Maps a tool slug to its lazily loaded client UI. Each tool's code (and its
 * engine/worker) is downloaded only on that tool's page, never on the home page.
 */
import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import { ToolLoading } from "@/components/tool-ui/ToolLoading";
import type { InputSpec } from "@/lib/registry/types";
import type { ToolUiProps } from "./types";

// Each tool declares the input spec it expects (file or text); the registry
// guarantees the slug's spec matches, hence the single cast below.
const loaders = {
  "merge-pdf": dynamic(() => import("./pdf/merge-pdf/MergePdfTool"), { ssr: false, loading: () => <ToolLoading /> }),
  "split-pdf": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.SplitPdfTool), { ssr: false, loading: () => <ToolLoading /> }),
  "extract-pdf-pages": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.ExtractPdfPagesTool), { ssr: false, loading: () => <ToolLoading /> }),
  "delete-pdf-pages": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.DeletePdfPagesTool), { ssr: false, loading: () => <ToolLoading /> }),
  "reorder-pdf-pages": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.ReorderPdfPagesTool), { ssr: false, loading: () => <ToolLoading /> }),
  "rotate-pdf-pages": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.RotatePdfPagesTool), { ssr: false, loading: () => <ToolLoading /> }),
  "pdf-to-png": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.PdfToPngTool), { ssr: false, loading: () => <ToolLoading /> }),
  "pdf-to-text": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.PdfToTextTool), { ssr: false, loading: () => <ToolLoading /> }),
  "jpg-to-pdf": dynamic(() => import("./pdf/images-to-pdf/ImagesToPdfTool").then((m) => m.ImagesToPdfTool), { ssr: false, loading: () => <ToolLoading /> }),
  "png-to-pdf": dynamic(() => import("./pdf/images-to-pdf/ImagesToPdfTool").then((m) => m.ImagesToPdfTool), { ssr: false, loading: () => <ToolLoading /> }),
  "jpg-to-png": dynamic(() => import("./image/tools").then((m) => m.JpgToPngTool), { ssr: false, loading: () => <ToolLoading /> }),
  "png-to-jpg": dynamic(() => import("./image/tools").then((m) => m.PngToJpgTool), { ssr: false, loading: () => <ToolLoading /> }),
  "resize-image": dynamic(() => import("./image/tools").then((m) => m.ResizeImageTool), { ssr: false, loading: () => <ToolLoading /> }),
  "crop-image": dynamic(() => import("./image/tools").then((m) => m.CropImageTool), { ssr: false, loading: () => <ToolLoading /> }),
  "compress-jpg": dynamic(() => import("./image/tools").then((m) => m.CompressJpgTool), { ssr: false, loading: () => <ToolLoading /> }),
  "create-zip": dynamic(() => import("./archive/CreateZipTool").then((m) => m.CreateZipTool), { ssr: false, loading: () => <ToolLoading /> }),
  "extract-zip": dynamic(() => import("./archive/ExtractZipTool").then((m) => m.ExtractZipTool), { ssr: false, loading: () => <ToolLoading /> }),
  "word-counter": dynamic(() => import("./text/WordCounterTool").then((m) => m.WordCounterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "json-formatter": dynamic(() => import("./dev/JsonFormatterTool").then((m) => m.JsonFormatterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "json-validator": dynamic(() => import("./dev/JsonFormatterTool").then((m) => m.JsonValidatorTool), { ssr: false, loading: () => <ToolLoading /> }),
  "json-minifier": dynamic(() => import("./dev/JsonFormatterTool").then((m) => m.JsonMinifierTool), { ssr: false, loading: () => <ToolLoading /> }),
  "uuid-generator": dynamic(() => import("./dev/UuidTool").then((m) => m.UuidTool), { ssr: false, loading: () => <ToolLoading /> }),
  "unix-timestamp-converter": dynamic(() => import("./dev/TimestampTool").then((m) => m.TimestampTool), { ssr: false, loading: () => <ToolLoading /> }),
  "uppercase-converter": dynamic(() => import("./text/transform-tools").then((m) => m.UppercaseTool), { ssr: false, loading: () => <ToolLoading /> }),
  "lowercase-converter": dynamic(() => import("./text/transform-tools").then((m) => m.LowercaseTool), { ssr: false, loading: () => <ToolLoading /> }),
  "title-case-converter": dynamic(() => import("./text/transform-tools").then((m) => m.TitleCaseTool), { ssr: false, loading: () => <ToolLoading /> }),
  "sentence-case-converter": dynamic(() => import("./text/transform-tools").then((m) => m.SentenceCaseTool), { ssr: false, loading: () => <ToolLoading /> }),
  "remove-duplicate-lines": dynamic(() => import("./text/transform-tools").then((m) => m.RemoveDuplicateLinesTool), { ssr: false, loading: () => <ToolLoading /> }),
  "sort-lines-alphabetically": dynamic(() => import("./text/transform-tools").then((m) => m.SortLinesTool), { ssr: false, loading: () => <ToolLoading /> }),
  "reverse-lines": dynamic(() => import("./text/transform-tools").then((m) => m.ReverseLinesTool), { ssr: false, loading: () => <ToolLoading /> }),
  "shuffle-lines": dynamic(() => import("./text/transform-tools").then((m) => m.ShuffleLinesTool), { ssr: false, loading: () => <ToolLoading /> }),
  "remove-empty-lines": dynamic(() => import("./text/transform-tools").then((m) => m.RemoveEmptyLinesTool), { ssr: false, loading: () => <ToolLoading /> }),
  "normalize-whitespace": dynamic(() => import("./text/transform-tools").then((m) => m.NormalizeWhitespaceTool), { ssr: false, loading: () => <ToolLoading /> }),
  "find-and-replace-text": dynamic(() => import("./text/transform-tools").then((m) => m.FindReplaceTool), { ssr: false, loading: () => <ToolLoading /> }),
  "remove-html-tags": dynamic(() => import("./text/transform-tools").then((m) => m.RemoveHtmlTagsTool), { ssr: false, loading: () => <ToolLoading /> }),
  "strip-accents": dynamic(() => import("./text/transform-tools").then((m) => m.StripAccentsTool), { ssr: false, loading: () => <ToolLoading /> }),
  "unicode-normalizer": dynamic(() => import("./text/transform-tools").then((m) => m.UnicodeNormalizerTool), { ssr: false, loading: () => <ToolLoading /> }),
  "text-line-numbering": dynamic(() => import("./text/transform-tools").then((m) => m.LineNumberingTool), { ssr: false, loading: () => <ToolLoading /> }),
  "base64-encoder": dynamic(() => import("./text/transform-tools").then((m) => m.Base64EncoderTool), { ssr: false, loading: () => <ToolLoading /> }),
  "base64-decoder": dynamic(() => import("./text/transform-tools").then((m) => m.Base64DecoderTool), { ssr: false, loading: () => <ToolLoading /> }),
  "url-encoder": dynamic(() => import("./text/transform-tools").then((m) => m.UrlEncoderTool), { ssr: false, loading: () => <ToolLoading /> }),
  "url-decoder": dynamic(() => import("./text/transform-tools").then((m) => m.UrlDecoderTool), { ssr: false, loading: () => <ToolLoading /> }),
  "html-entity-encoder": dynamic(() => import("./text/transform-tools").then((m) => m.HtmlEntityEncoderTool), { ssr: false, loading: () => <ToolLoading /> }),
  "html-entity-decoder": dynamic(() => import("./text/transform-tools").then((m) => m.HtmlEntityDecoderTool), { ssr: false, loading: () => <ToolLoading /> }),
  "sha-256-text-hash": dynamic(() => import("./security/tools").then((m) => m.Sha256Tool), { ssr: false, loading: () => <ToolLoading /> }),
  "sha-512-text-hash": dynamic(() => import("./security/tools").then((m) => m.Sha512Tool), { ssr: false, loading: () => <ToolLoading /> }),
  "sha-1-legacy-checksum": dynamic(() => import("./security/tools").then((m) => m.Sha1Tool), { ssr: false, loading: () => <ToolLoading /> }),
  "md5-legacy-checksum": dynamic(() => import("./security/tools").then((m) => m.Md5Tool), { ssr: false, loading: () => <ToolLoading /> }),
  "password-generator": dynamic(() => import("./random/tools").then((m) => m.PasswordTool), { ssr: false, loading: () => <ToolLoading /> }),
  "random-number-generator": dynamic(() => import("./random/tools").then((m) => m.RandomNumberTool), { ssr: false, loading: () => <ToolLoading /> }),
  "random-name-picker": dynamic(() => import("./random/tools").then((m) => m.RandomNamePickerTool), { ssr: false, loading: () => <ToolLoading /> }),
  "random-team-generator": dynamic(() => import("./random/tools").then((m) => m.RandomTeamGeneratorTool), { ssr: false, loading: () => <ToolLoading /> }),
  "length-converter": dynamic(() => import("./units/tools").then((m) => m.LengthConverterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "area-converter": dynamic(() => import("./units/tools").then((m) => m.AreaConverterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "volume-converter": dynamic(() => import("./units/tools").then((m) => m.VolumeConverterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "mass-converter": dynamic(() => import("./units/tools").then((m) => m.MassConverterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "temperature-converter": dynamic(() => import("./units/tools").then((m) => m.TemperatureConverterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "speed-converter": dynamic(() => import("./units/tools").then((m) => m.SpeedConverterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "pressure-converter": dynamic(() => import("./units/tools").then((m) => m.PressureConverterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "energy-converter": dynamic(() => import("./units/tools").then((m) => m.EnergyConverterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "power-converter": dynamic(() => import("./units/tools").then((m) => m.PowerConverterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "angle-converter": dynamic(() => import("./units/tools").then((m) => m.AngleConverterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "digital-storage-converter": dynamic(() => import("./units/tools").then((m) => m.DigitalStorageConverterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "percentage-calculator": dynamic(() => import("./math/tools").then((m) => m.PercentageTool), { ssr: false, loading: () => <ToolLoading /> }),
  "percentage-change-calculator": dynamic(() => import("./math/tools").then((m) => m.PercentageChangeTool), { ssr: false, loading: () => <ToolLoading /> }),
  "gcd-calculator": dynamic(() => import("./math/tools").then((m) => m.GcdTool), { ssr: false, loading: () => <ToolLoading /> }),
  "lcm-calculator": dynamic(() => import("./math/tools").then((m) => m.LcmTool), { ssr: false, loading: () => <ToolLoading /> }),
  "prime-number-checker": dynamic(() => import("./math/tools").then((m) => m.PrimeCheckerTool), { ssr: false, loading: () => <ToolLoading /> }),
  "prime-factorization": dynamic(() => import("./math/tools").then((m) => m.PrimeFactorizationTool), { ssr: false, loading: () => <ToolLoading /> }),
  "discount-calculator": dynamic(() => import("./finance/tools").then((m) => m.DiscountTool), { ssr: false, loading: () => <ToolLoading /> }),
  "vat-calculator": dynamic(() => import("./finance/tools").then((m) => m.VatTool), { ssr: false, loading: () => <ToolLoading /> }),
  "tip-calculator": dynamic(() => import("./finance/tools").then((m) => m.TipTool), { ssr: false, loading: () => <ToolLoading /> }),
  "bill-splitter": dynamic(() => import("./finance/tools").then((m) => m.BillSplitterTool), { ssr: false, loading: () => <ToolLoading /> }),
  "loan-payment-calculator": dynamic(() => import("./finance/tools").then((m) => m.LoanTool), { ssr: false, loading: () => <ToolLoading /> }),
  "compound-interest-calculator": dynamic(() => import("./finance/tools").then((m) => m.CompoundInterestTool), { ssr: false, loading: () => <ToolLoading /> }),
  "age-calculator": dynamic(() => import("./dates/DateTools").then((m) => m.AgeTool), { ssr: false, loading: () => <ToolLoading /> }),
  "date-difference-calculator": dynamic(() => import("./dates/DateTools").then((m) => m.DateDifferenceTool), { ssr: false, loading: () => <ToolLoading /> }),
  "add-days-to-date": dynamic(() => import("./dates/DateTools").then((m) => m.AddToDateTool), { ssr: false, loading: () => <ToolLoading /> }),
  "business-days-calculator": dynamic(() => import("./dates/DateTools").then((m) => m.BusinessDaysTool), { ssr: false, loading: () => <ToolLoading /> }),
  "regex-tester": dynamic(() => import("./regex/RegexTool").then((m) => m.RegexTool), { ssr: false, loading: () => <ToolLoading /> }),
  "text-diff": dynamic(() => import("./diff/DiffTool").then((m) => m.TextDiffTool), { ssr: false, loading: () => <ToolLoading /> }),
  "code-diff": dynamic(() => import("./diff/DiffTool").then((m) => m.CodeDiffTool), { ssr: false, loading: () => <ToolLoading /> }),
  "dice-roller": dynamic(() => import("./random/tools").then((m) => m.DiceRollerTool), { ssr: false, loading: () => <ToolLoading /> }),
  "coin-flip-simulator": dynamic(() => import("./random/tools").then((m) => m.CoinFlipTool), { ssr: false, loading: () => <ToolLoading /> }),
  "hex-to-rgb": dynamic(() => import("./color/ColorTools").then((m) => m.HexToRgbTool), { ssr: false, loading: () => <ToolLoading /> }),
  "rgb-to-hex": dynamic(() => import("./color/ColorTools").then((m) => m.RgbToHexTool), { ssr: false, loading: () => <ToolLoading /> }),
  "rgb-to-hsl": dynamic(() => import("./color/ColorTools").then((m) => m.RgbToHslTool), { ssr: false, loading: () => <ToolLoading /> }),
  "hsl-to-rgb": dynamic(() => import("./color/ColorTools").then((m) => m.HslToRgbTool), { ssr: false, loading: () => <ToolLoading /> }),
  "color-contrast-checker": dynamic(() => import("./color/ColorTools").then((m) => m.ContrastTool), { ssr: false, loading: () => <ToolLoading /> }),
  "qr-code-generator": dynamic(() => import("./qr/QrTool").then((m) => m.QrTool), { ssr: false, loading: () => <ToolLoading /> }),
} as unknown as Record<string, ComponentType<ToolUiProps<InputSpec>>>;

export function ToolRenderer(props: ToolUiProps<InputSpec>) {
  const Cmp = loaders[props.slug];
  if (!Cmp) return null;
  return <Cmp {...props} />;
}
