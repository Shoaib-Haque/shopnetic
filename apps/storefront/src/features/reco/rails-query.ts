import type { RecoRailsQuery } from '@shopnetic/contracts';

/** The rails query as the API reads it: arrays as repeated keys (`exclude=a&exclude=b`). */
export function railsSearchParams(query: RecoRailsQuery): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const v of value) params.append(key, String(v));
    else params.set(key, String(value));
  }
  return params;
}
