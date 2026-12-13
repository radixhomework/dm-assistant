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

/** The violated constraint's name, from wherever the code sat. */
export function constraintNameOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const direct = (error as { constraint_name?: string }).constraint_name;
  const cause = (error as { cause?: { constraint_name?: string } }).cause?.constraint_name;
  return direct ?? cause;
}

/** The foreign-key violation of one named constraint. */
export function isForeignKeyViolationOf(error: unknown, constraint: string): boolean {
  return isForeignKeyViolation(error) && constraintNameOf(error) === constraint;
}
