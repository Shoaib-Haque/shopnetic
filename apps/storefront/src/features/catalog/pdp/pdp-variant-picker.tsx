'use client';

import type { MouseEvent } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@shopnetic/ui';
import { localized } from '@/lib/localized';
import { usePdpSelection } from './pdp-selection';
import { selectionOf, valueState, variantForValue, type ValueState } from './variant-model';

const STATE_CLASS: Record<ValueState, string> = {
  selected: 'border-primary ring-2 ring-primary text-foreground',
  available: 'border-border hover:border-foreground/60 text-foreground',
  outOfStock: 'border-dashed border-border text-muted-foreground hover:border-foreground/40',
  unavailable:
    'border-dashed border-border bg-muted/40 text-muted-foreground hover:border-foreground/40',
};

/** Plain click → instant client switch; modified clicks (new tab) keep the real link. */
function isPlainClick(e: MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/**
 * One picker per variant axis, in seller order (plan/26 section 4). Every value
 * is a real `<a href="?v=…">` so the picker works and is crawlable without JS.
 * A value not offered with the current other choices stays clickable and jumps
 * to the closest combination that has it (the old picker kept the wrong size).
 */
export function PdpVariantPicker() {
  const t = useTranslations('catalog.pdp');
  const { product, locale, variant, hrefFor, select } = usePdpSelection();
  if (product.options.length === 0 || product.variants.length < 2) return null;

  const current = selectionOf(variant);

  return (
    <div className="flex flex-col gap-4">
      {product.options.map((option) => {
        const optionName = localized(option.nameI18n, locale, option.code);
        const selectedValue = option.values.find(
          (val) => current.get(option.optionTypeId) === val.id,
        );
        const labelId = `pdp-option-${option.optionTypeId}`;
        const isSwatch = option.values.some((val) => val.hexColor || val.swatchImageUrl);

        return (
          <div
            key={option.optionTypeId}
            role="group"
            aria-labelledby={labelId}
            className="flex flex-col gap-2"
          >
            <p id={labelId} className="text-body-sm">
              <span className="text-muted-foreground">{optionName}: </span>
              <span className="font-semibold">
                {selectedValue
                  ? localized(selectedValue.nameI18n, locale, selectedValue.code)
                  : '—'}
              </span>
            </p>
            <ul className="flex flex-wrap gap-2">
              {option.values.map((val) => {
                const target = variantForValue(
                  product.variants,
                  current,
                  option.optionTypeId,
                  val.id,
                );
                if (!target) return null;
                const state = valueState(product.variants, current, option.optionTypeId, val.id);
                const name = localized(val.nameI18n, locale, val.code);
                const stateNote =
                  state === 'outOfStock'
                    ? t('valueOutOfStock')
                    : state === 'unavailable'
                      ? t('valueUnavailable')
                      : null;

                return (
                  <li key={val.id}>
                    <a
                      href={hrefFor(target.id)}
                      aria-current={state === 'selected' ? 'true' : undefined}
                      title={stateNote ? `${name} — ${stateNote}` : name}
                      onClick={(e) => {
                        if (!isPlainClick(e)) return;
                        e.preventDefault();
                        if (state !== 'selected') select(target.id);
                      }}
                      className={cn(
                        'flex min-h-11 items-center justify-center border bg-surface text-body-sm transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                        // Swatches: 44px circles (a pill with the name from sm); sizes: chips (plan/40 section 5.4).
                        isSwatch
                          ? 'min-w-11 gap-2 rounded-full px-1.5 sm:pr-3'
                          : 'min-w-14 rounded-control px-3 font-medium',
                        STATE_CLASS[state],
                      )}
                    >
                      {isSwatch && (
                        <span
                          aria-hidden="true"
                          // Never dimmed: a faded black chip reads as grey. The dashed border signals state.
                          className="h-7 w-7 shrink-0 rounded-full border border-black/15 bg-cover bg-center"
                          style={
                            val.swatchImageUrl
                              ? { backgroundImage: `url("${val.swatchImageUrl}")` }
                              : { backgroundColor: val.hexColor ?? undefined }
                          }
                        />
                      )}
                      <span
                        className={cn(
                          isSwatch && 'sr-only sm:not-sr-only sm:pr-1',
                          state !== 'available' && state !== 'selected' && 'line-through',
                        )}
                      >
                        {name}
                      </span>
                      {stateNote && <span className="sr-only"> ({stateNote})</span>}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
