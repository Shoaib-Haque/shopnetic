'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { MapPin, X } from 'lucide-react';
import { zipCodeSchema } from '@shopnetic/contracts';

export const ZIP_COOKIE = 'sn_zip';
export const ZIP_EVENT = 'sn-zip-change';

export function readStoredZip(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)sn_zip=([^;]+)/);
  if (match && match[1]) return decodeURIComponent(match[1]);
  try {
    return window.localStorage.getItem(ZIP_COOKIE) ?? '';
  } catch {
    return '';
  }
}

function saveZip(zip: string): void {
  if (typeof document === 'undefined') return;
  const clean = zip.trim().slice(0, 12);
  document.cookie = `${ZIP_COOKIE}=${encodeURIComponent(clean)}; path=/; max-age=${60 * 60 * 24 * 90}; samesite=lax`;
  try {
    window.localStorage.setItem(ZIP_COOKIE, clean);
  } catch {
    // Ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(ZIP_EVENT, { detail: { zip: clean } }));
}

/**
 * Header "Deliver to" ZIP code picker for visitors (plan/54 SR-D13, SR-T19).
 * Stores the ZIP in a cookie so PDP and cart can show delivery estimates without sign-in.
 * `inline` is the row in the phone menu: always visible, the form opens below it.
 */
export function AisleZipPicker({ inline = false }: { inline?: boolean }) {
  const t = useTranslations('catalog.redesign.zip');
  const [open, setOpen] = useState(false);
  const [zip, setZip] = useState('');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const initial = readStoredZip();
    setZip(initial);
    setDraft(initial);
    const onChange = () => setZip(readStoredZip());
    window.addEventListener(ZIP_EVENT, onChange);
    return () => window.removeEventListener(ZIP_EVENT, onChange);
  }, []);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleaned = draft.trim();
    if (cleaned.length > 0 && !zipCodeSchema.safeParse(cleaned).success) {
      setError(t('invalid'));
      return;
    }
    setError('');
    saveZip(cleaned);
    setZip(cleaned);
    setOpen(false);
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          setDraft(zip);
          setError('');
          setOpen((v) => !v);
        }}
        className={
          inline
            ? 'flex items-center gap-2'
            : 'hidden h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition hover:bg-[var(--mist)] lg:inline-flex'
        }
        aria-expanded={open}
        aria-label={zip ? t('deliverTo', { zip }) : t('set')}
      >
        <MapPin className="size-4 text-[var(--link)]" aria-hidden="true" />
        <span className={inline ? '' : 'max-w-[90px] truncate'}>
          {inline ? (zip ? t('deliverTo', { zip }) : t('set')) : zip || t('short')}
        </span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label={t('dialog')}
          className={`rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 ${
            inline ? 'mx-5 my-2' : 'absolute right-0 top-12 z-50 w-72 shadow-xl'
          }`}
        >
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold text-[var(--ink)]">{t('title')}</h3>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t('close')}
              className="rounded-full p-1 hover:bg-[var(--mist)]"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          <p className="mb-3 text-xs text-[var(--soft)]">{t('body')}</p>
          <form onSubmit={onSubmit} className="grid gap-2.5">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={t('placeholder')}
              aria-label={t('dialog')}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'aisle-zip-error' : undefined}
              inputMode="numeric"
              autoComplete="postal-code"
              autoFocus
              className="h-10 rounded-xl border border-[var(--line)] bg-[var(--paper)] px-3 text-sm text-[var(--ink)] outline-none focus:border-[var(--ink)]"
            />
            {error ? (
              <p id="aisle-zip-error" role="alert" className="text-xs font-medium text-destructive">
                {error}
              </p>
            ) : null}
            <div className="flex gap-2">
              <button
                type="submit"
                className="inline-flex h-10 flex-1 items-center justify-center rounded-full bg-[var(--btn)] px-4 text-sm font-semibold text-[var(--btn-t)] hover:opacity-90"
              >
                {t('save')}
              </button>
              {zip ? (
                <button
                  type="button"
                  onClick={() => {
                    saveZip('');
                    setZip('');
                    setDraft('');
                    setOpen(false);
                  }}
                  className="inline-flex h-10 items-center justify-center rounded-full border border-[var(--line)] px-3 text-sm font-medium text-[var(--ink)] hover:bg-[var(--mist)]"
                >
                  {t('clear')}
                </button>
              ) : null}
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
