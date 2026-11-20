import type { SVGProps } from 'react';

export function OrdersIllustration(props: SVGProps<SVGSVGElement>) {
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
      {/* Ground plane aura */}
      <ellipse cx="80" cy="100" rx="48" ry="10" fill="hsl(var(--primary) / 0.12)" />

      {/* Isometric delivery box */}
      <path
        d="M80 30l36 18-36 18-36-18 36-18z"
        fill="hsl(var(--primary) / 0.12)"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M44 48v36l36 18V66L44 48z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M116 48v36l-36 18V66l36-18z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Tape strip across top */}
      <path
        d="M74 33l12 6-12 6-12-6 12-6zM80 45v21"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="2 2"
      />
      {/* Tracking stamp icon badge */}
      <circle
        cx="106"
        cy="40"
        r="10"
        fill="hsl(var(--surface, 0 0% 100%))"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M102 40l3 3 5-5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
