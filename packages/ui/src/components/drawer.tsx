'use client';

import {
  type ComponentPropsWithoutRef,
  type ElementRef,
  forwardRef,
  type HTMLAttributes,
} from 'react';
import * as RDialog from '@radix-ui/react-dialog';
import { cn } from '../lib/cn';
import {
  DialogHeader,
  DialogTitle,
  OverlayCloseButton,
  isToastInteraction,
} from '../lib/overlay-parts';

/**
 * Slide-in side panel over the same Radix primitive `Modal` uses (focus
 * trap, Escape-to-close, backdrop click-to-close — real dialog semantics,
 * just positioned at an edge and animated as a slide instead of a centered
 * scale-in). Use for a collapsible group of controls (filters, bulk
 * settings) that's too much for the page's own toolbar row but doesn't
 * warrant leaving the page (plan/CODING-RULES.md G11 — panel-scale
 * transitions get the slower 300ms treatment, matching the sidebar's own
 * mobile drawer, not a popover's quick 100–150ms).
 *
 * `<Drawer open onOpenChange>` … `<DrawerContent>` with `<DrawerHeader>` /
 * `<DrawerTitle>` / `<DrawerBody>` inside.
 */
export const Drawer = RDialog.Root;
export const DrawerTrigger = RDialog.Trigger;
export const DrawerClose = RDialog.Close;

export interface DrawerContentProps extends ComponentPropsWithoutRef<typeof RDialog.Content> {
  /** Already-localized label for the close button (defaults to "Close"). */
  closeLabel?: string;
  /** Edge the panel slides in from. Defaults to `right` (detail/edit panels); `left` is for navigation. */
  side?: 'left' | 'right';
}

export const DrawerContent = forwardRef<ElementRef<typeof RDialog.Content>, DrawerContentProps>(
  function DrawerContent(
    { className, children, closeLabel = 'Close', side = 'right', ...props },
    ref,
  ) {
    return (
      <RDialog.Portal>
        <RDialog.Overlay
          className={cn(
            'fixed inset-0 z-50 bg-foreground/40 transition-opacity duration-300 ease-out',
            'data-[state=closed]:opacity-0 data-[state=open]:opacity-100',
          )}
        />
        <RDialog.Content
          ref={ref}
          className={cn(
            'fixed inset-y-0 z-50 flex w-full max-w-sm flex-col border-border',
            'bg-background shadow-xl transition-transform duration-300 ease-out focus:outline-none',
            'motion-reduce:transition-none',
            side === 'left'
              ? 'left-0 border-r data-[state=closed]:-translate-x-full'
              : 'right-0 border-l data-[state=closed]:translate-x-full',
            'data-[state=open]:translate-x-0',
            className,
          )}
          {...props}
          onPointerDownOutside={(e) => {
            if (isToastInteraction(e)) {
              e.preventDefault();
            }
            props.onPointerDownOutside?.(e);
          }}
          onInteractOutside={(e) => {
            if (isToastInteraction(e)) {
              e.preventDefault();
            }
            props.onInteractOutside?.(e);
          }}
          onCloseAutoFocus={(e) => {
            props.onCloseAutoFocus?.(e);
            if (typeof document !== 'undefined') {
              document.body.style.pointerEvents = '';
            }
          }}
        >
          {children}
          <OverlayCloseButton as={RDialog.Close} position="corner-lg" closeLabel={closeLabel} />
        </RDialog.Content>
      </RDialog.Portal>
    );
  },
);

export const DrawerHeader = DialogHeader;
export const DrawerTitle = DialogTitle;

export function DrawerBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4', className)}
      {...props}
    />
  );
}
