export class UnauthorizedError extends Error {
  constructor() {
    super("unauthenticated");
  }
}

/**
 * An API error carrying the backend's stable error code (PRE-SPEC §1):
 * the backend never returns formatted human messages — callers translate
 * `errors.<code>` through the i18n catalogs, falling back to the message.
 * `data` carries the refusal's payload (the `asset_in_use` records).
 */
export class ApiError extends Error {
  readonly code?: string;
  readonly data?: unknown;
  constructor(message: string, code?: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data as unknown;
  }
}

/** Fetch wrapper: JSON in/out, credentials included, typed errors. */
export async function api<T>(
  path: string,
  options?: Omit<RequestInit, "body"> & { body?: unknown },
): Promise<T> {
  const { body, ...rest } = options ?? {};
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    ...rest,
    body: body === undefined ? undefined : (JSON.stringify(body) as RequestInit["body"]),
  });
  if (res.status === 401) throw new UnauthorizedError();
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as
      | { message?: string; code?: string }
      | null;
    const message = payload?.message ?? res.statusText;
    if (payload?.code) {
      // The whole refusal travels: its payload names what it refuses
      // (the field keys of a fields_invalid, the records of an asset_in_use).
      throw new ApiError(message, payload.code, payload);
    }
    throw new Error(message);
  }
  try {
    return (await res.json()) as T;
  } catch {
    // Void endpoints answer with an empty body (204 or empty 200): no JSON.
    return undefined as T;
  }
}
