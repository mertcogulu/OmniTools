/**
 * Typed access to the planned-tool backlog (catalog/tool-catalog.json).
 *
 * Catalog entries are planning metadata. `processingCandidate` and
 * `formatFamily` are hints, not runtime claims, and must never be shown as
 * working features. They are used for roadmap counts and "planned" listings.
 */
import catalogJson from "@/catalog/tool-catalog.json";
import { categoryIdForCatalogName, type CategoryId } from "./categories";

export interface CatalogEntry {
  id: string;
  category: string;
  slug: string;
  name: string;
  /** L = local candidate, H = heavy/hybrid candidate, S = server/network. */
  processingCandidate: "L" | "H" | "S";
  phase: number;
  formatFamily: string;
  status: string;
}

export const CATALOG: readonly CatalogEntry[] = catalogJson as CatalogEntry[];

export function catalogEntriesForCategory(categoryId: CategoryId): CatalogEntry[] {
  return CATALOG.filter((e) => categoryIdForCatalogName(e.category) === categoryId);
}

export function catalogEntryBySlug(slug: string): CatalogEntry | undefined {
  return CATALOG.find((e) => e.slug === slug);
}
