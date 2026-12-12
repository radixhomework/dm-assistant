/**
 * Detects a PostgreSQL foreign-key-constraint violation surfaced
 * through drizzle (the code sits on the error or its cause, depending
 * on the driver version) — the shape of isUniqueViolation. Two codes
 * cover the constraint's two sides: `23503` when a row references a
 * key that does not exist, `23001` when a RESTRICT constraint refuses
 * to let the referenced row go.
 */
export function isForeignKeyViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = (error as { code?: string }).code;
  const causeCode = (error as { cause?: { code?: string } }).cause?.code;
  return [code, causeCode].some((value) => value === "23503" || value === "23001");
}
