import type { SVGProps } from 'react';

export function NotFoundIllustration(props: SVGProps<SVGSVGElement>) {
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
      {/* Ground plane */}
      <ellipse cx="80" cy="98" rx="46" ry="10" fill="hsl(var(--primary) / 0.12)" />

      {/* Compass rose or map marker */}
      <circle cx="80" cy="56" r="32" stroke="currentColor" strokeWidth="1.5" />
      <circle
        cx="80"
        cy="56"
        r="24"
        stroke="currentColor"
        strokeWidth="1"
        strokeDasharray="3 3"
        opacity="0.6"
      />

      {/* Compass needle */}
      <polygon
        points="80,32 86,56 80,50 74,56"
        fill="hsl(var(--primary) / 0.12)"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <polygon
        points="80,80 86,56 80,62 74,56"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="80" cy="56" r="3" fill="currentColor" />

      {/* Compass tick marks */}
      <path
        d="M80 20v4M80 88v4M44 56h4M112 56h4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
