// The App Router runs Next's bundled React canary, which exports `ViewTransition`
// (see node_modules/next/dist/docs/01-app/02-guides/view-transitions.md). The npm
// @types only declare it as `unstable_ViewTransition` in `react/experimental`, so
// declare the stable name here. Plain `react` (unit tests) may not export it; the
// `ProductMorph` wrapper falls back to rendering children.
import type { ExoticComponent, ViewTransitionProps } from 'react';
import type {} from 'react/experimental';

declare module 'react' {
  /** `default` is newer than these typings: the class for any transition not matched by enter/exit/update/share. */
  export const ViewTransition:
    | ExoticComponent<ViewTransitionProps & { default?: 'none' | 'auto' | (string & {}) }>
    | undefined;
}
