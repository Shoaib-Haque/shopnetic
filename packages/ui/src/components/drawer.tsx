'use client';

import {
  type ComponentPropsWithoutRef,
  type ElementRef,
  forwardRef,
  type HTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type MouseEvent as ReactMouseEvent,
  useRef,
} from 'react';
import * as RDialog from '@radix-ui/react-dialog';
import {
  LazyMotion,
  animate,
  domMax,
  m,
  useDragControls,
  useMotionValue,
  useReducedMotion,
  type PanInfo,
} from 'framer-motion';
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
  /**
   * Edge the panel slides in from. Defaults to `right` (detail/edit panels);
   * `left` is for navigation; `bottom` is a mobile sheet with a grab handle
   * and drag-to-close (plan/40 section 4.7).
   */
  side?: 'left' | 'right' | 'bottom';
}

/** Drag past this share of the sheet's height (or fling faster) to close. */
export const SHEET_CLOSE_DISTANCE = 0.25;
/** px/s — a quick downward flick closes even a short drag. */
export const SHEET_CLOSE_VELOCITY = 500;

/** Pure close rule for the bottom sheet (exported for tests). */
export function shouldCloseSheet(offsetY: number, velocityY: number, height: number): boolean {
  return offsetY > height * SHEET_CLOSE_DISTANCE || velocityY > SHEET_CLOSE_VELOCITY;
}

const SPRING_BACK = { type: 'spring', stiffness: 400, damping: 30 } as const;

export const DrawerContent = forwardRef<ElementRef<typeof RDialog.Content>, DrawerContentProps>(
  function DrawerContent(
    { className, children, closeLabel = 'Close', side = 'right', ...props },
    ref,
  ) {
    if (side === 'bottom') {
      return (
        <BottomSheetContent ref={ref} className={className} closeLabel={closeLabel} {...props}>
          {children}
        </BottomSheetContent>
      );
    }
    return (
      <RDialog.Portal>
        <RDialog.Overlay
          className={cn(
            'fixed inset-0 z-50 bg-foreground/40 dark:bg-black/60 transition-opacity duration-300 ease-out',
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

type BottomSheetProps = Omit<DrawerContentProps, 'side'>;

/**
 * Bottom sheet: Radix dialog semantics (focus trap, Escape, backdrop) plus a
 * motion `drag="y"` started from the grab handle / header strip only, so the
 * scrollable body never fights the gesture. Released past 25% of the height
 * or faster than 500 px/s → slides off and closes; otherwise springs back.
 * The handle is also a real close button (tap / keyboard), which is the whole
 * behaviour under reduced motion (no drag).
 */
const BottomSheetContent = forwardRef<ElementRef<typeof RDialog.Content>, BottomSheetProps>(
  function BottomSheetContent({ className, children, closeLabel = 'Close', ...props }, ref) {
    const reduce = useReducedMotion() ?? false;
    const controls = useDragControls();
    const y = useMotionValue(0);
    const sheetRef = useRef<HTMLDivElement | null>(null);
    const handleRef = useRef<HTMLButtonElement | null>(null);
    // A drag that ends on the handle also fires its click — swallow that one.
    const draggedRef = useRef(false);

    const startDrag = (e: ReactPointerEvent<HTMLElement>) => {
      if (reduce) return;
      draggedRef.current = false;
      controls.start(e);
    };

    const onDragEnd = (_: unknown, info: PanInfo) => {
      const height = sheetRef.current?.offsetHeight ?? 0;
      if (shouldCloseSheet(info.offset.y, info.velocity.y, height)) {
        // Slide off, then close. The timeout is a floor, not a race: the close
        // must not depend on animation frames (a throttled/background tab).
        let closed = false;
        const close = () => {
          if (closed) return;
          closed = true;
          draggedRef.current = false;
          handleRef.current?.click();
        };
        void animate(y, height, { duration: 0.15, ease: [0.4, 0, 1, 1] }).then(close);
        window.setTimeout(close, 220);
      } else {
        // A4: reset draggedRef after spring-back so the NEXT handle tap is not
        // swallowed by the stale `draggedRef.current === true` guard.
        draggedRef.current = false;
        void animate(y, 0, SPRING_BACK);
      }
    };

    const onHandleClick = (e: ReactMouseEvent<HTMLButtonElement>) => {
      if (draggedRef.current) {
        e.preventDefault();
        draggedRef.current = false;
      }
    };

    const setRefs = (node: HTMLDivElement | null) => {
      sheetRef.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    };

    return (
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-drawer bg-foreground/40 dark:bg-black/60" />
        <LazyMotion features={domMax} strict={false}>
          <RDialog.Content
            asChild
            {...props}
            onPointerDownOutside={(e) => {
              if (isToastInteraction(e)) e.preventDefault();
              props.onPointerDownOutside?.(e);
            }}
            onInteractOutside={(e) => {
              if (isToastInteraction(e)) e.preventDefault();
              props.onInteractOutside?.(e);
            }}
            onCloseAutoFocus={(e) => {
              props.onCloseAutoFocus?.(e);
              if (typeof document !== 'undefined') document.body.style.pointerEvents = '';
            }}
          >
            <m.div
              ref={setRefs}
              data-side="bottom"
              style={{ y }}
              drag={reduce ? false : 'y'}
              dragListener={false}
              dragControls={controls}
              dragConstraints={{ top: 0 }}
              dragElastic={{ top: 0, bottom: 0 }}
              dragMomentum={false}
              onDragStart={() => {
                draggedRef.current = true;
              }}
              onDragEnd={onDragEnd}
              className={cn(
                // Enter is CSS (`sn-sheet-in`, static under RM) so the sheet is
                // always on screen even if JS animation frames are throttled.
                'sn-sheet-in fixed inset-x-0 bottom-0 z-drawer flex max-h-[85dvh] flex-col rounded-t-card',
                'bg-surface pb-[env(safe-area-inset-bottom)] shadow-3 focus:outline-none',
                className,
              )}
            >
              <div
                className="flex h-11 shrink-0 cursor-grab touch-none items-center justify-center active:cursor-grabbing"
                onPointerDown={startDrag}
              >
                <RDialog.Close asChild>
                  <button
                    ref={handleRef}
                    type="button"
                    aria-label={closeLabel}
                    data-sheet-handle=""
                    onClick={onHandleClick}
                    className="flex h-11 w-24 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      aria-hidden="true"
                      className="h-1 w-9 rounded-full bg-muted-foreground/40"
                    />
                  </button>
                </RDialog.Close>
              </div>
              <div className="flex min-h-0 flex-1 flex-col">{children}</div>
              <OverlayCloseButton as={RDialog.Close} position="corner-lg" closeLabel={closeLabel} />
            </m.div>
          </RDialog.Content>
        </LazyMotion>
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
