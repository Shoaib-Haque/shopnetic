import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

const customTwMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [
        'text-display',
        'text-h1',
        'text-h2',
        'text-h3',
        'text-body',
        'text-body-sm',
        'text-caption',
      ],
      rounded: ['rounded-card', 'rounded-control', 'rounded-pill'],
      shadow: ['shadow-1', 'shadow-2', 'shadow-3'],
      'font-family': ['font-sans'],
      z: ['z-sticky', 'z-header', 'z-drawer', 'z-modal', 'z-toast'],
    },
  },
});

/** Merge conditional + conflicting Tailwind classes with full support for design system tokens. */
export function cn(...inputs: ClassValue[]): string {
  return customTwMerge(clsx(inputs));
}
