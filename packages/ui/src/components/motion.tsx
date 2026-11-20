'use client';

import { forwardRef, type ReactNode } from 'react';
import {
  m,
  LazyMotion,
  domAnimation,
  domMax,
  AnimatePresence,
  useReducedMotion,
  type HTMLMotionProps,
  type Transition,
} from 'framer-motion';
import { cn } from '../lib/cn';
import { Button, type ButtonProps } from './button';

export { m, m as motion, LazyMotion, domAnimation, domMax, AnimatePresence, useReducedMotion };
export { Reveal, type RevealProps } from './reveal';
export { NumberRoll, type NumberRollProps } from './number-roll';

/** Standard Motion Provider wrapping tree with domAnimation (approx. 5KB initial) */
export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={domAnimation} strict={false}>
      {children}
    </LazyMotion>
  );
}

/** Spring configuration settling in <= 400ms */
export const SPRING_TRANSITION: Transition = {
  type: 'spring',
  stiffness: 400,
  damping: 30,
};

/** Standard smooth transition 150-250ms */
export const SMOOTH_TRANSITION: Transition = {
  duration: 0.2,
  ease: [0.16, 1, 0.3, 1],
};

export interface MotionButtonProps extends ButtonProps {
  /** Optional custom tap scale. Defaults to 0.97. */
  tapScale?: number;
}

/**
 * Button enhanced with subtle spring press/scale feedback.
 * Automatically bypassed when prefers-reduced-motion is active.
 */
export const MotionButton = forwardRef<HTMLButtonElement, MotionButtonProps>(function MotionButton(
  { tapScale = 0.97, disabled, loading, children, ...props },
  ref,
) {
  const shouldReduceMotion = useReducedMotion();
  const isDisabled = disabled ?? loading;

  return (
    <LazyMotion features={domAnimation} strict={false}>
      <m.div
        className="inline-flex"
        {...(!isDisabled && !shouldReduceMotion ? { whileTap: { scale: tapScale } } : {})}
        transition={SPRING_TRANSITION}
      >
        <Button ref={ref} disabled={disabled} loading={loading ?? false} {...props}>
          {children}
        </Button>
      </m.div>
    </LazyMotion>
  );
});

export interface AnimatedCollapseProps {
  open: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * Smooth accordion / collapsible container.
 * Height and opacity animate smoothly between 0 and auto.
 */
export function AnimatedCollapse({ open, children, className }: AnimatedCollapseProps) {
  const shouldReduceMotion = useReducedMotion();

  if (shouldReduceMotion) {
    return open ? <div className={className}>{children}</div> : null;
  }

  return (
    <LazyMotion features={domAnimation} strict={false}>
      <AnimatePresence initial={false}>
        {open && (
          <m.div
            initial={{ height: 0, opacity: 0, overflow: 'hidden' }}
            animate={{
              height: 'auto',
              opacity: 1,
              overflow: 'visible',
              transition: {
                height: { duration: 0.25, ease: [0.16, 1, 0.3, 1] },
                opacity: { duration: 0.2, delay: 0.05 },
              },
            }}
            exit={{
              height: 0,
              opacity: 0,
              overflow: 'hidden',
              transition: {
                height: { duration: 0.2, ease: [0.16, 1, 0.3, 1] },
                opacity: { duration: 0.15 },
              },
            }}
            className={className}
          >
            {children}
          </m.div>
        )}
      </AnimatePresence>
    </LazyMotion>
  );
}

export interface FadeInProps extends HTMLMotionProps<'div'> {
  children: ReactNode;
  delay?: number;
}

/**
 * Subtle transform/opacity fade-in container for skeleton to content transitions.
 */
export function FadeIn({ children, className, delay = 0, ...props }: FadeInProps) {
  const shouldReduceMotion = useReducedMotion();

  if (shouldReduceMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <LazyMotion features={domAnimation} strict={false}>
      <m.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6 }}
        transition={{ duration: 0.2, delay, ease: [0.16, 1, 0.3, 1] }}
        className={className}
        {...props}
      >
        {children}
      </m.div>
    </LazyMotion>
  );
}

export interface CountdownRingProps {
  remainingSeconds: number;
  totalSeconds?: number;
  size?: number;
  strokeWidth?: number;
  className?: string;
}

/**
 * SVG animated countdown progress ring for stock reservation holds.
 */
export function CountdownRing({
  remainingSeconds,
  totalSeconds = 300, // 5 minutes default
  size = 28,
  strokeWidth = 3,
  className,
}: CountdownRingProps) {
  const shouldReduceMotion = useReducedMotion();
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const progress = Math.max(0, Math.min(1, remainingSeconds / totalSeconds));
  const strokeDashoffset = circumference * (1 - progress);

  return (
    <svg
      data-testid="countdown-ring"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={cn('-rotate-90 text-warning', className)}
      aria-hidden="true"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        className="stroke-muted"
        strokeWidth={strokeWidth}
        fill="transparent"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        className="stroke-current transition-all duration-1000 ease-linear"
        strokeWidth={strokeWidth}
        strokeDasharray={circumference}
        strokeDashoffset={shouldReduceMotion ? 0 : strokeDashoffset}
        strokeLinecap="round"
        fill="transparent"
      />
    </svg>
  );
}

/**
 * One-shot checkmark success burst for order placement confirmation.
 */
export function SuccessCheckBurst({ size = 56, className }: { size?: number; className?: string }) {
  const shouldReduceMotion = useReducedMotion();

  if (shouldReduceMotion) {
    return (
      <div
        className={cn(
          'inline-flex items-center justify-center rounded-full bg-success/15 text-success',
          className,
        )}
        style={{ width: size, height: size }}
      >
        <svg
          width={size * 0.5}
          height={size * 0.5}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </div>
    );
  }

  return (
    <LazyMotion features={domAnimation} strict={false}>
      <m.div
        initial={{ scale: 0, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 350, damping: 25 }}
        className={cn(
          'inline-flex items-center justify-center rounded-full bg-success/15 text-success',
          className,
        )}
        style={{ width: size, height: size }}
      >
        <m.svg
          width={size * 0.5}
          height={size * 0.5}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <m.path
            d="M4 12l5 5L20 6"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.3, delay: 0.15, ease: 'easeOut' }}
          />
        </m.svg>
      </m.div>
    </LazyMotion>
  );
}
