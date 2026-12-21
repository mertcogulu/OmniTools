import type { IconName } from "@/components/ui/icon-names";

/**
 * The 20 categories of the OmniTools catalog. `catalogName` must match the
 * `category` field used in catalog/tool-catalog.json exactly.
 * Localized names and descriptions live in messages/<locale>.json under
 * `categories.<id>`.
 */
export const CATEGORIES = [
  { id: "pdf", catalogName: "PDF", icon: "FileText" },
  { id: "pdf-conversion", catalogName: "PDF Conversion", icon: "FileOutput" },
  { id: "image-conversion", catalogName: "Image Conversion", icon: "Images" },
  { id: "image-editing", catalogName: "Image Editing", icon: "Crop" },
  { id: "archive-files", catalogName: "Archive & Files", icon: "FolderArchive" },
  { id: "video", catalogName: "Video", icon: "Clapperboard" },
  { id: "audio", catalogName: "Audio", icon: "AudioLines" },
  { id: "office-documents", catalogName: "Office & Documents", icon: "Briefcase" },
  { id: "text", catalogName: "Text", icon: "Type" },
  { id: "developer", catalogName: "Developer", icon: "Braces" },
  { id: "data-spreadsheet", catalogName: "Data & Spreadsheet", icon: "Table" },
  { id: "math-units", catalogName: "Math & Units", icon: "Calculator" },
  { id: "daily-finance", catalogName: "Daily & Finance", icon: "Wallet" },
  { id: "qr-generators", catalogName: "QR & Generators", icon: "QrCode" },
  { id: "design-web", catalogName: "Design & Web", icon: "Palette" },
  { id: "security-privacy", catalogName: "Security & Privacy", icon: "ShieldCheck" },
  { id: "internet-network", catalogName: "Internet & Network", icon: "Globe" },
  { id: "student-productivity", catalogName: "Student & Productivity", icon: "GraduationCap" },
  { id: "ocr-ai", catalogName: "OCR & AI", icon: "ScanText" },
  { id: "3d-engineering", catalogName: "3D & Engineering", icon: "Box" },
] as const satisfies readonly { id: string; catalogName: string; icon: IconName }[];

export type Category = (typeof CATEGORIES)[number];
export type CategoryId = Category["id"];

export function getCategory(id: string): Category | undefined {
  return CATEGORIES.find((c) => c.id === id);
}

export function categoryIdForCatalogName(name: string): CategoryId | undefined {
  return CATEGORIES.find((c) => c.catalogName === name)?.id;
}
