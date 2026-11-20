import type { SVGProps } from 'react';

export function CartIllustration(props: SVGProps<SVGSVGElement>) {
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
      {/* Soft background aura/plate */}
      <ellipse cx="80" cy="98" rx="46" ry="10" fill="hsl(var(--primary) / 0.12)" />

      {/* Cart body */}
      <path
        d="M34 32h14l13 46h48l11-34H54"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Front basket accent lines */}
      <path
        d="M66 44v24M80 44v24M94 44v24M58 56h54"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="2 3"
      />
      {/* Wheels */}
      <circle cx="65" cy="88" r="5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="103" cy="88" r="5" stroke="currentColor" strokeWidth="1.5" />
      {/* Handle */}
      <path
        d="M34 32l-6-10h-8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
