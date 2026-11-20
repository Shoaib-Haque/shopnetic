import type { SVGProps } from 'react';

export function SearchIllustration(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 160 120"
      width="160"
      height="120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      {/* Background shadow aura */}
      <ellipse cx="80" cy="100" rx="42" ry="9" fill="hsl(var(--primary) / 0.12)" />

      {/* Floating search lens glass with tint */}
      <circle
        cx="74"
        cy="52"
        r="28"
        fill="hsl(var(--primary) / 0.12)"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      {/* Inner reflection curve */}
      <path
        d="M60 38a20 20 0 0122-4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Magnifier handle */}
      <path
        d="M95 73l22 22a4 4 0 01-5.6 5.6L89 79"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Search dots / particles */}
      <circle cx="42" cy="46" r="2" fill="currentColor" opacity="0.4" />
      <circle cx="116" cy="36" r="2.5" fill="currentColor" opacity="0.4" />
      <circle cx="124" cy="58" r="1.5" fill="currentColor" opacity="0.4" />
    </svg>
  );
}
