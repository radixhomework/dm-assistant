import { api } from "./client.js";

/**
 * The external-references capability (deep-link catalogue): the
 * reference-source registry, the entries and their bulk import —
 * links only, never content (GOVERNANCE §4).
 */

export type ExternalSourceView = {
  id: string;
  name: string;
  urlTemplate: string | null;
  enabled: boolean;
};

export type ExternalRefView = {
  id: string;
  sourceId: string;
  sourceName: string;
  kind: string;
  name: string;
  url: string;
};

export type RefImportReport = {
  created: Array<{ kind: string; name: string; url: string }>;
  updated: Array<{ kind: string; name: string; url: string }>;
  skipped: Array<{ name: string; reason: string }>;
};

/** The registry — admin listing (disabled sources included, they must
 * stay re-enableable). */
export function fetchExternalSources(): Promise<ExternalSourceView[]> {
  return api<ExternalSourceView[]>("/api/admin/external-sources");
}

export function createExternalSource(input: {
  name: string;
  urlTemplate?: string;
}): Promise<ExternalSourceView> {
  return api<ExternalSourceView>("/api/admin/external-sources", {
    method: "POST",
    body: input,
  });
}

export function updateExternalSource(
  id: string,
  input: { name?: string; urlTemplate?: string | null; enabled?: boolean },
): Promise<ExternalSourceView> {
  return api<ExternalSourceView>(`/api/admin/external-sources/${id}`, {
    method: "PATCH",
    body: input,
  });
}

/** The DM-wide catalogue read (enabled sources only): feeds the
 * Reference channel; the admin entries view reuses it. */
export function fetchExternalRefs(filters?: {
  source?: string;
  kind?: string;
  name?: string;
}): Promise<ExternalRefView[]> {
  const params = new URLSearchParams();
  if (filters?.source) params.set("source", filters.source);
  if (filters?.kind) params.set("kind", filters.kind);
  if (filters?.name) params.set("name", filters.name);
  const query = params.toString();
  return api<ExternalRefView[]>(`/api/external-refs${query ? `?${query}` : ""}`);
}

export function createExternalRef(input: {
  sourceId: string;
  kind: string;
  name: string;
  url: string;
}): Promise<ExternalRefView> {
  return api<ExternalRefView>("/api/admin/external-refs", {
    method: "POST",
    body: input,
  });
}

export function updateExternalRef(
  id: string,
  input: { kind?: string; name?: string; url?: string },
): Promise<ExternalRefView> {
  return api<ExternalRefView>(`/api/admin/external-refs/${id}`, {
    method: "PATCH",
    body: input,
  });
}

export function deleteExternalRef(id: string): Promise<void> {
  return api<void>(`/api/admin/external-refs/${id}`, { method: "DELETE" });
}

/** The bulk JSON import targeted at one source (documented format,
 * docs/external-references.md): multipart like the catalog import. */
export async function importExternalRefs(
  sourceId: string,
  file: File,
): Promise<RefImportReport> {
  const form = new FormData();
  form.append("sourceId", sourceId);
  form.append("file", file);
  // FormData posts as multipart/form-data: no Content-Type header —
  // the browser sets it with the boundary.
  const response = await fetch("/api/admin/external-refs/import", {
    method: "POST",
    body: form,
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { message?: string; code?: string }
      | null;
    const { ApiError } = await import("./client.js");
    throw new ApiError(payload?.message ?? response.statusText, payload?.code);
  }
  return (await response.json()) as RefImportReport;
}

/** The source-scoped purge (DM feedback 2026-11-29, mirrors the
 * catalog purge): preview one source's entries, confirm the removal. */
export type RefPurgeItem = ExternalRefView;

export type RefPurgeReport = {
  deleted: number;
  removed: Array<{ kind: string; name: string }>;
};

export function fetchRefPurgePreview(sourceId: string): Promise<RefPurgeItem[]> {
  return api<RefPurgeItem[]>(
    `/api/admin/external-refs/purge?sourceId=${encodeURIComponent(sourceId)}`,
  );
}

export function confirmRefPurge(
  sourceId: string,
  ids: string[],
): Promise<RefPurgeReport> {
  return api<RefPurgeReport>("/api/admin/external-refs/purge", {
    method: "POST",
    body: { sourceId, ids },
  });
}
