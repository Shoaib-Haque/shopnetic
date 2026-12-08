'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { TaxCodeOption, TaxCodeSource } from '@shopnetic/contracts';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  SearchInput,
  useComboboxKeyboardNav,
} from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';
import { listTaxCodes } from './api';

/** Shown at most at once; the search narrows the rest (Stripe has a few hundred codes). */
const MAX_SHOWN = 80;

export interface InheritedTaxCode {
  code: string;
  source: Exclude<TaxCodeSource, 'product'>;
  /** The category that sets it (`source = category`). */
  categoryName: string | null;
}

/**
 * Stripe tax code picker (plan/33 TX-T3, TX-T4). `value = null` means "inherit": the first option
 * names what then applies (`inherited`). Only codes from Stripe's list can be picked.
 */
export function TaxCodePicker({
  id,
  value,
  onChange,
  inherited,
  disabled = false,
  invalid = false,
}: {
  id?: string;
  value: string | null;
  onChange: (code: string | null) => void;
  inherited: InheritedTaxCode;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const t = useTranslations('catalog.tax');
  const [codes, setCodes] = useState<TaxCodeOption[] | null>(null);
  const [loadError, setLoadError] = useState<'offline' | 'generic' | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(() => {
    setLoadError(null);
    listTaxCodes()
      .then(setCodes)
      .catch((e: unknown) =>
        setLoadError(e instanceof AdminApiError && e.code === 'OFFLINE' ? 'offline' : 'generic'),
      );
  }, []);
  useEffect(load, [load]);

  const nameOf = useCallback(
    (code: string) => codes?.find((c) => c.id === code)?.name ?? null,
    [codes],
  );

  const inheritLabel = useMemo(() => {
    const name = nameOf(inherited.code) ?? inherited.code;
    return inherited.source === 'category' && inherited.categoryName
      ? t('inheritFrom', { name, category: inherited.categoryName })
      : t('inheritDefault', { name });
  }, [inherited, nameOf, t]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = codes ?? [];
    const hits = q
      ? all.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.id.includes(q) ||
            c.description.toLowerCase().includes(q),
        )
      : all;
    return hits.slice(0, MAX_SHOWN);
  }, [codes, query]);

  const pick = (code: string | null) => {
    onChange(code);
    setOpen(false);
    setQuery('');
  };

  const { listboxRef, handleKeyDown, getOptionProps } = useComboboxKeyboardNav({
    open,
    itemCount: 1 + shown.length,
    onSelect: (index) => pick(index === 0 ? null : (shown[index - 1]?.id ?? value)),
    onClose: () => setOpen(false),
    resetOn: [shown],
  });

  const triggerLabel =
    value === null ? inheritLabel : `${nameOf(value) ?? t('unknownName')} · ${value}`;

  const optionClass = (selected: boolean, highlighted: boolean) =>
    `flex w-full items-start justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
      highlighted
        ? 'bg-accent text-accent-foreground'
        : selected
          ? 'bg-accent/80 font-medium text-accent-foreground'
          : 'text-foreground hover:bg-accent hover:text-accent-foreground'
    }`;

  return (
    <div className="space-y-1">
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery('');
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            id={id}
            role="combobox"
            aria-expanded={open}
            aria-haspopup="listbox"
            disabled={disabled || codes === null}
            data-testid="tax-code-picker"
            className={`flex h-9 w-full items-center justify-between rounded-md border bg-background px-3 py-1.5 text-xs shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${
              invalid ? 'border-destructive' : 'border-border'
            }`}
          >
            <span
              className={`truncate text-left ${value === null ? 'text-muted-foreground' : 'font-medium text-foreground'}`}
            >
              {codes === null && !loadError ? t('loading') : triggerLabel}
            </span>
            <ChevronsUpDown className="ml-2 size-3.5 shrink-0 text-muted-foreground opacity-70" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={4}
          hideClose
          className="z-[60] w-[var(--radix-popover-trigger-width)] min-w-[18rem] max-w-[32rem] p-2 shadow-lg"
          onWheel={(e) => e.stopPropagation()}
        >
          <SearchInput
            value={query}
            onValueChange={setQuery}
            onKeyDown={handleKeyDown}
            placeholder={t('search')}
            className="mb-2"
            inputClassName="h-8 text-xs"
            autoFocus
          />
          <div
            ref={listboxRef}
            role="listbox"
            aria-label={t('label')}
            className="max-h-64 space-y-0.5 overflow-y-auto pr-1"
            onWheel={(e) => e.stopPropagation()}
          >
            {(() => {
              const { onMouseEnter, isHighlighted } = getOptionProps(0);
              return (
                <button
                  type="button"
                  role="option"
                  aria-selected={value === null}
                  onMouseEnter={onMouseEnter}
                  onClick={() => pick(null)}
                  className={optionClass(value === null, isHighlighted)}
                >
                  <span className="text-muted-foreground">{inheritLabel}</span>
                  {value === null && <Check className="size-3.5 shrink-0 text-primary" />}
                </button>
              );
            })()}
            {shown.length === 0 ? (
              <div className="py-4 text-center text-xs text-muted-foreground">{t('empty')}</div>
            ) : (
              shown.map((c, i) => {
                const { onMouseEnter, isHighlighted } = getOptionProps(i + 1);
                const selected = c.id === value;
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    title={c.description}
                    onMouseEnter={onMouseEnter}
                    onClick={() => pick(c.id)}
                    className={optionClass(selected, isHighlighted)}
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{c.name}</span>
                      <span className="block font-mono text-[10px] text-muted-foreground">
                        {c.id}
                      </span>
                    </span>
                    {selected && <Check className="mt-0.5 size-3.5 shrink-0 text-primary" />}
                  </button>
                );
              })
            )}
          </div>
        </PopoverContent>
      </Popover>
      {loadError ? (
        <p role="alert" className="flex items-center gap-2 text-[11px] text-destructive">
          {t(loadError === 'offline' ? 'loadOffline' : 'loadError')}
          <button
            type="button"
            onClick={load}
            className="underline underline-offset-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {t('retry')}
          </button>
        </p>
      ) : (
        <p className="text-[11px] text-muted-foreground">{t('hint')}</p>
      )}
    </div>
  );
}
