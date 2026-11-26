/**
 * Safe, side-effect-free notification template renderer (`plan/15` section 2).
 * Supports `{{key}}` and dotted `{{nested.key}}` interpolation; missing keys
 * resolve to `""` without throwing.
 */
export function renderNotificationTemplate(
  template: string,
  data: Record<string, unknown>,
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, pathKey: string) => {
    const parts = pathKey.split('.');
    let current: unknown = data;
    for (const part of parts) {
      if (current === null || typeof current !== 'object') return '';
      current = (current as Record<string, unknown>)[part];
    }
    if (current === null || current === undefined) return '';
    if (
      typeof current === 'string' ||
      typeof current === 'number' ||
      typeof current === 'boolean'
    ) {
      return String(current);
    }
    return '';
  });
}
