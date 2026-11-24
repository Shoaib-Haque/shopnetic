/** Narrows an unknown (e.g. Prisma Json) value to a plain object; arrays are not records. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
