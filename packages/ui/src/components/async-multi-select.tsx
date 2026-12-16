'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Plus, X } from 'lucide-react';
import { cn } from '../lib/cn';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { SearchInput } from './search-input';
import { useComboboxKeyboardNav } from './use-combobox-keyboard-nav';

export interface AsyncMultiSelectOption {
  id: string;
  label: string;
  /** Second line under the label (a slug, a SKU, …). */
  sublabel?: string | undefined;
}

export interface AsyncMultiSelectLabels {
  add: string;
  searchPlaceholder: string;
  empty: string;
  loading: string;
  error: string;
  /** Accessible name of a chip's remove button, e.g. `Remove ${label}`. */
  remove: (label: string) => string;
}

export interface AsyncMultiSelectProps {
  id?: string;
  value: readonly AsyncMultiSelectOption[];
  onChange: (next: AsyncMultiSelectOption[]) => void;
  /** Called with the debounced search text when the list is open. */
  loadOptions: (query: string) => Promise<AsyncMultiSelectOption[]>;
  labels: AsyncMultiSelectLabels;
  disabled?: boolean;
  invalid?: boolean;
  max?: number;
  ariaLabel?: string;
  /** The caller shows the chosen items itself (e.g. with a preview and an order). */
  hideChips?: boolean;
}

const DEBOUNCE_MS = 250;

/**
 * Pick several items from a server-searched list: chosen items show as chips, "Add" opens a
 * searchable list where each row toggles. Keyboard: arrows + Enter, Escape closes.
 */
export function AsyncMultiSelect({
  id,
  value,
  onChange,
  loadOptions,
  labels,
  disabled = false,
  invalid = false,
  max,
  ariaLabel,
  hideChips = false,
}: AsyncMultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<AsyncMultiSelectOption[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const reqNo = useRef(0);
  const loadRef = useRef(loadOptions);
  loadRef.current = loadOptions;

  useEffect(() => {
    if (!open) return;
    const no = ++reqNo.current;
    setState('loading');
    const handle = setTimeout(() => {
      loadRef
        .current(query.trim())
        .then((rows) => {
          if (no !== reqNo.current) return;
          setOptions(rows);
          setState('idle');
        })
        .catch(() => {
          if (no === reqNo.current) setState('error');
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [open, query]);

  const selected = new Set(value.map((v) => v.id));
  const full = max !== undefined && value.length >= max;

  const toggle = (option: AsyncMultiSelectOption) => {
    if (selected.has(option.id)) {
      onChange(value.filter((v) => v.id !== option.id));
    } else if (!full) {
      onChange([...value, option]);
    }
  };

  const { listboxRef, handleKeyDown, getOptionProps } = useComboboxKeyboardNav({
    open,
    itemCount: options.length,
    onSelect: (index) => {
      const option = options[index];
      if (option) toggle(option);
    },
    onClose: () => setOpen(false),
    resetOn: [options],
  });

  return (
    <div className="space-y-2">
      {!hideChips && value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={ariaLabel}>
          {value.map((v) => (
            <li
              key={v.id}
              className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted/60 py-0.5 pl-2.5 pr-1 text-xs"
            >
              <span className="truncate">{v.label}</span>
              <button
                type="button"
                disabled={disabled}
                aria-label={labels.remove(v.label)}
                onClick={() => onChange(value.filter((x) => x.id !== v.id))}
                className="grid size-6 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
              >
                <X className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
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
            disabled={disabled || full}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-label={ariaLabel ? `${labels.add}: ${ariaLabel}` : labels.add}
            className={cn(
              'inline-flex min-h-10 items-center gap-1.5 rounded-md border border-dashed px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
              invalid ? 'border-destructive text-destructive' : 'border-border',
            )}
          >
            <Plus className="size-3.5" aria-hidden />
            {labels.add}
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={4}
          hideClose
          className="z-[60] w-[min(26rem,calc(100vw-2rem))] p-2 shadow-lg"
          onWheel={(e) => e.stopPropagation()}
        >
          <SearchInput
            value={query}
            onValueChange={setQuery}
            onKeyDown={handleKeyDown}
            placeholder={labels.searchPlaceholder}
            className="mb-2"
            inputClassName="h-9 text-sm"
            autoFocus
          />
          <div
            ref={listboxRef}
            role="listbox"
            aria-multiselectable
            className="max-h-64 space-y-0.5 overflow-y-auto pr-1"
            onWheel={(e) => e.stopPropagation()}
          >
            {state === 'loading' && options.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
                {labels.loading}
              </div>
            ) : state === 'error' ? (
              <div role="alert" className="py-6 text-center text-xs text-destructive">
                {labels.error}
              </div>
            ) : options.length === 0 ? (
              <div className="py-6 text-center text-xs text-muted-foreground">{labels.empty}</div>
            ) : (
              options.map((option, index) => {
                const isSelected = selected.has(option.id);
                const { onMouseEnter, isHighlighted } = getOptionProps(index);
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    aria-label={option.label}
                    disabled={!isSelected && full}
                    onMouseEnter={onMouseEnter}
                    onClick={() => toggle(option)}
                    className={cn(
                      'flex min-h-10 w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-sm transition-colors disabled:opacity-50',
                      isHighlighted
                        ? 'bg-accent text-accent-foreground'
                        : 'hover:bg-accent hover:text-accent-foreground',
                    )}
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{option.label}</span>
                      {option.sublabel && (
                        <span className="truncate text-[11px] text-muted-foreground">
                          {option.sublabel}
                        </span>
                      )}
                    </span>
                    {isSelected && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                  </button>
                );
              })
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
