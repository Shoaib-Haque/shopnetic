'use client';

/**
 * Single-shot order-placed checkmark that draws itself once under 1 s (plan/54 SR-D21 M10).
 * No confetti; respects `prefers-reduced-motion` via CSS. Heading text renders immediately.
 */
export function AisleOrderTick({ size = 88 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 88 88"
      fill="none"
      aria-hidden="true"
      className="aisle-order-tick shrink-0"
    >
      <circle cx="44" cy="44" r="39" stroke="currentColor" strokeWidth="5" />
      <path
        d="M27 45.5L39 57.5L62 32.5"
        stroke="currentColor"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
