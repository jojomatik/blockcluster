import { createError, type H3Event } from "h3";
import { useRuntimeConfig } from "nitropack/runtime";
import adapter from "#db-viewer-adapter";
import type { DbViewerAdapter, DbViewerUser } from "../types";

export interface DbViewerServerConfig {
  schemas: string[];
  restrictedTables: string[];
  maxItemsPerPage: number;
  defaultItemsPerPage: number;
}

export function getAdapter(): DbViewerAdapter {
  return adapter as DbViewerAdapter;
}

export function getViewerConfig(event: H3Event): DbViewerServerConfig {
  return useRuntimeConfig(event).dbViewer as DbViewerServerConfig;
}

/**
 * Throws a 404 unless the viewer is enabled, and otherwise lets the adapter authorize the user.
 *
 * @param event the current request event.
 * @returns the current user.
 */
export async function requireViewer(event: H3Event): Promise<DbViewerUser> {
  if (!useRuntimeConfig(event).public.dbViewer) {
    throw createError({ statusCode: 404, statusMessage: "Not found" });
  }
  return await getAdapter().authorize(event);
}
