/** Prisma's `contains` / `startsWith` do not escape the LIKE wildcards. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}
