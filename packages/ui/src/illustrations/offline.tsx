import type { SVGProps } from 'react';

export function OfflineIllustration(props: SVGProps<SVGSVGElement>) {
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
      <ellipse cx="80" cy="100" rx="42" ry="9" fill="hsl(var(--primary) / 0.12)" />

      {/* Cloud outline */}
      <path
        d="M52 74h56a18 18 0 005-35.3 22 22 0 00-42.3-5.2A16 16 0 0052 74z"
        fill="hsl(var(--primary) / 0.12)"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Disconnection slash / lightning bolt with break */}
      <path d="M48 94l64-68" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />

      {/* Signal arc hints */}
      <path
        d="M72 58a8 8 0 0116 0"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray="2 3"
      />
    </svg>
  );
}
