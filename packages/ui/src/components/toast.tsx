'use client';

import { useEffect, useRef, useState } from 'react';
import { Toaster as SonnerToaster, toast } from 'sonner';
import { CheckCircle2, CircleAlert, Info, type LucideIcon } from 'lucide-react';
import { cn } from '../lib/cn';

/**
 * Project toast layer over `sonner` (plan/CODING-RULES.md D1). Mount `<Toaster/>`
 * once in the app shell; call `notify.*` from anywhere. Messages are
 * already-localized strings (the library stays framework-agnostic).
 *
 * - `notify.saved` / `notify.error` / `notify.info` — one `BarToast` box, tone
 *   sets the icon and colours; every one carries a shrinking timer bar that runs
 *   the toast's `duration` (default 3s; pass `ms` to `error` to hold it longer).
 * - `notify.undo`  — dark toast with an **Undo** button + a 20s timer bar. Only
 *   the latest one is live: a fixed toast id means each call replaces the
 *   previous and restarts a full window (plan/CODING-RULES.md section G8).
 *
 * Width: our custom toasts are `min(356px, 100vw - 2rem)` so the box — and the
 * Undo button — never runs off a narrow screen (sonner's built-in toasts shrink
 * below 600px on their own; `toast.custom` content does not).
 *
 * Our toasts keep their own time (`useToastTimer`), sonner's is switched off: the
 * bar and the message stop together while the pointer or the keyboard focus is on
 * the toast, or the tab is hidden, and go on together (plan/54 SR-D21 M12).
 */

const DEFAULT_MS = 3000;
const UNDO_MS = 20_000;
const UNDO_ID = 'sn-undo';
/** neutralises the sonner wrapper so only our own box paints (no border ring) */
const BARE = { background: 'transparent', border: 'none', boxShadow: 'none', padding: 0 } as const;

export function Toaster({ topOffset = 72 }: { topOffset?: number }) {
  return (
    <SonnerToaster
      position="top-center"
      offset={topOffset}
      gap={8}
      duration={DEFAULT_MS}
      style={{ pointerEvents: 'auto' }}
      // sonner's default collapses a stack so only the newest toast is
      // fully shown, older ones receding behind it — wrong here since an
      // Undo toast's only job is staying reachable for its whole window;
      // an unrelated success toast landing on top of it (the 2026-09-18
      // fix) must not visually bury it. `expand` keeps every toast in the
      // stack fully shown at all times.
      expand
      toastOptions={{
        style: {
          background: 'hsl(var(--background))',
          color: 'hsl(var(--foreground))',
          border: '1px solid hsl(var(--border))',
        },
      }}
    />
  );
}

/**
 * A shrinking progress bar that drains over `ms` — the toast timer bar,
 * exported so any other "this resolves itself after N seconds" UI (e.g. an
 * auto-redirect screen) uses the same one instead of a local reinvention
 * (plan/CODING-RULES.md D3). Static/full-width by default; toasts overlay it
 * on their own box via `className` (`absolute inset-x-0 bottom-0`).
 */
export function TimerBar({
  ms,
  className,
  paused = false,
}: {
  ms: number;
  className?: string;
  paused?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn('block h-0.5 w-full origin-left', className ?? 'bg-success/60')}
      style={{
        animation: `sn-toast-timer ${ms}ms linear forwards`,
        animationPlayState: paused ? 'paused' : 'running',
      }}
    />
  );
}

/** Calls `onEnd` after `ms`, not counting the time the toast is held or the tab is hidden. */
function useToastTimer(ms: number, onEnd: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const [pointer, setPointer] = useState(false);
  const [focus, setFocus] = useState(false);
  const [hidden, setHidden] = useState(false);
  const left = useRef(ms);
  const end = useRef(onEnd);
  end.current = onEnd;
  const paused = pointer || focus || hidden;

  useEffect(() => {
    const stop = new AbortController();
    const { signal } = stop;
    const update = () => setHidden(document.hidden);
    update();
    document.addEventListener('visibilitychange', update, { signal });
    // The keyboard first lands on sonner's own list item around our box.
    const item = box.current?.closest<HTMLElement>('[data-sonner-toast]') ?? box.current;
    item?.addEventListener('pointerenter', () => setPointer(true), { signal });
    item?.addEventListener('pointerleave', () => setPointer(false), { signal });
    item?.addEventListener('focusin', () => setFocus(true), { signal });
    item?.addEventListener('focusout', () => setFocus(false), { signal });
    return () => stop.abort();
  }, []);

  useEffect(() => {
    if (paused) return;
    const startedAt = Date.now();
    const timer = setTimeout(() => end.current(), left.current);
    return () => {
      clearTimeout(timer);
      left.current = Math.max(0, left.current - (Date.now() - startedAt));
    };
  }, [paused]);

  return { box, paused };
}

type Tone = 'success' | 'error' | 'info';
const TONE: Record<Tone, { box: string; icon: string; bar: string; Icon: LucideIcon }> = {
  success: {
    box: 'border-success/30 bg-success-muted',
    icon: 'text-success',
    bar: 'bg-success/60',
    Icon: CheckCircle2,
  },
  error: {
    box: 'border-destructive/30 bg-destructive-muted',
    icon: 'text-destructive',
    bar: 'bg-destructive/60',
    Icon: CircleAlert,
  },
  info: {
    box: 'border-border bg-background',
    icon: 'text-muted-foreground',
    bar: 'bg-muted-foreground/40',
    Icon: Info,
  },
};

function BarToast({
  tone,
  message,
  ms,
  onEnd,
}: {
  tone: Tone;
  message: string;
  ms: number;
  onEnd: () => void;
}) {
  const s = TONE[tone];
  const { box, paused } = useToastTimer(ms, onEnd);
  return (
    <div
      ref={box}
      role="status"
      className={cn(
        'relative flex w-[min(356px,100vw_-_2rem)] items-center gap-2.5 overflow-hidden rounded-md',
        'border px-3.5 py-3 text-sm text-foreground shadow-md',
        s.box,
      )}
    >
      <s.Icon className={cn('mt-0.5 size-4 shrink-0 self-start', s.icon)} aria-hidden />
      <span className="line-clamp-2 min-w-0 flex-1" title={message}>
        {message}
      </span>
      <TimerBar
        ms={ms}
        paused={paused}
        className={cn('pointer-events-none absolute inset-x-0 bottom-0', s.bar)}
      />
    </div>
  );
}

function UndoToast({
  message,
  ms,
  undoLabel,
  onUndo,
  onEnd,
}: {
  message: string;
  ms: number;
  undoLabel: string;
  onUndo: () => void;
  onEnd: () => void;
}) {
  const { box, paused } = useToastTimer(ms, onEnd);
  return (
    <div
      ref={box}
      role="status"
      className="relative flex w-[min(356px,100vw_-_2rem)] items-center gap-3 overflow-hidden rounded-md bg-foreground px-3.5 py-3 text-sm text-background shadow-md"
    >
      <span className="line-clamp-2 min-w-0 flex-1" title={message}>
        {message}
      </span>
      <button
        type="button"
        onClick={onUndo}
        className="-my-1 shrink-0 rounded px-2 py-1 font-semibold text-background underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-background"
      >
        {undoLabel}
      </button>
      <TimerBar
        ms={ms}
        paused={paused}
        className="pointer-events-none absolute inset-x-0 bottom-0 bg-background/40"
      />
    </div>
  );
}

function showBar(tone: Tone, message: string, ms: number): void {
  toast.custom(
    (id) => <BarToast tone={tone} message={message} ms={ms} onEnd={() => toast.dismiss(id)} />,
    { duration: Infinity, style: BARE },
  );
}

function showSaved(message: string, ms: number = DEFAULT_MS): void {
  showBar('success', message, ms);
}

function showError(message: string, ms: number = DEFAULT_MS): void {
  showBar('error', message, ms);
}

function showInfo(message: string, ms: number = DEFAULT_MS): void {
  showBar('info', message, ms);
}

interface UndoOptions {
  onUndo: () => void | Promise<void>;
  ms?: number;
  /** button text — pass a localized string; falls back to "Undo" */
  undoLabel?: string;
  /** shown after a successful undo — falls back to "Action undone." */
  undoneMessage?: string;
  /** shown if `onUndo` rejects; omit and the caller's `onUndo` owns error display */
  errorMessage?: string;
}

let undoShown = 0;

function showUndo(message: string, opts: UndoOptions): void {
  const shown = ++undoShown;
  const ms = opts.ms ?? UNDO_MS;
  const run = (): void => {
    toast.dismiss(UNDO_ID);
    void Promise.resolve()
      .then(opts.onUndo)
      .then(() => showSaved(opts.undoneMessage ?? 'Action undone.'))
      .catch(() => {
        if (opts.errorMessage) showError(opts.errorMessage);
      });
  };
  toast.custom(
    (id) => (
      <UndoToast
        // The id stays the same, so a new key is what starts a full window again.
        key={shown}
        message={message}
        ms={ms}
        undoLabel={opts.undoLabel ?? 'Undo'}
        onUndo={run}
        onEnd={() => toast.dismiss(id)}
      />
    ),
    { id: UNDO_ID, duration: Infinity, style: BARE },
  );
}

/** Dismiss whatever undo toast is currently showing, if any — for when the
 * action it offers to undo happens through a *different* path (e.g. an
 * archived-tab Restore for the same row a delete's undo toast is still
 * offering). Since `showUndo`'s toast always uses the one fixed `UNDO_ID`,
 * this can't distinguish *which* row's undo it's dismissing — the caller
 * is responsible for only calling this when it knows the live toast (if
 * any) really was for the same row, not a different one. */
function dismissUndo(): void {
  toast.dismiss(UNDO_ID);
}

export const notify = {
  saved: showSaved,
  error: showError,
  info: showInfo,
  undo: showUndo,
  dismissUndo,
};

export { toast };
