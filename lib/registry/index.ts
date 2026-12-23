import { CATEGORIES, type CategoryId } from "./categories";
import { catalogEntriesForCategory, type CatalogEntry } from "./catalog";
import { TOOLS } from "./tools";
import type { ToolDefinition } from "./types";

export { CATEGORIES, getCategory, type CategoryId } from "./categories";
export type { ToolDefinition, ToolStatus, FileKind } from "./types";

/** Tools that are live: routed, listed, searchable and indexable. */
export function getReleasedTools(): ToolDefinition[] {
  return TOOLS.filter((t) => t.status === "released");
}

/** Tools that get a route at all (released + experimental). */
export function getRoutableTools(): ToolDefinition[] {
  return TOOLS.filter((t) => t.status === "released" || t.status === "experimental");
}

export function getRoutableTool(slug: string): ToolDefinition | undefined {
  return getRoutableTools().find((t) => t.slug === slug);
}

export function getReleasedToolsInCategory(category: CategoryId): ToolDefinition[] {
  return getReleasedTools().filter((t) => t.category === category);
}

/** Backlog entries for a category that are not implemented yet. */
export function getPlannedInCategory(category: CategoryId): CatalogEntry[] {
  const implemented = new Set(TOOLS.map((t) => t.slug));
  return catalogEntriesForCategory(category).filter((e) => !implemented.has(e.slug));
}

/** Categories shown on the site: those with at least one released tool. Empty ones appear once a tool ships. */
export function getActiveCategories() {
  return CATEGORIES.filter((c) => getReleasedToolsInCategory(c.id).length > 0);
}

export function getCategoryStats() {
  return CATEGORIES.map((c) => ({
    id: c.id,
    released: getReleasedToolsInCategory(c.id).length,
    planned: getPlannedInCategory(c.id).length,
  }));
}

/** Related tools to render: released only, never links to planned work. */
export function getRelatedReleasedTools(tool: ToolDefinition): ToolDefinition[] {
  const released = getReleasedTools();
  return tool.related
    .map((slug) => released.find((t) => t.slug === slug))
    .filter((t): t is ToolDefinition => Boolean(t));
}
