import type { SVGProps } from 'react';

export function ErrorIllustration(props: SVGProps<SVGSVGElement>) {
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
      <ellipse cx="80" cy="98" rx="42" ry="9" fill="hsl(var(--primary) / 0.12)" />

      {/* Warning shield / rounded polygon */}
      <path
        d="M80 24l38 62a6 6 0 01-5.2 9H47.2a6 6 0 01-5.2-9l38-62a6 6 0 0110.4 0z"
        fill="hsl(var(--primary) / 0.12)"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Exclamation point inside shield */}
      <path d="M80 48v20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="80" cy="77" r="1.5" fill="currentColor" />

      {/* Floating accent bursts */}
      <path
        d="M40 38l-4-4M120 38l4-4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
