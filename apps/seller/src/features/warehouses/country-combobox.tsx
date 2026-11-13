'use client';

import { useMemo, useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { COUNTRIES } from '@shopnetic/contracts';
import { Popover, PopoverContent, PopoverTrigger, SearchInput } from '@shopnetic/ui';
import { useComboboxKeyboardNav } from '@/hooks/use-combobox-keyboard-nav';

export interface CountryComboboxProps {
  id?: string;
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
}

export function CountryCombobox({
  id,
  value,
  onChange,
  disabled = false,
  invalid = false,
  placeholder = 'Select country…',
  searchPlaceholder = 'Search countries…',
  emptyText = 'No countries found',
}: CountryComboboxProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const selectedCountry = useMemo(
    () => COUNTRIES.find((c) => c.code.toLowerCase() === (value ?? '').toLowerCase()),
    [value],
  );

  const filteredCountries = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return COUNTRIES;
    return COUNTRIES.filter(
      (c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q),
    );
  }, [search]);

  const { listboxRef, handleKeyDown, getOptionProps } = useComboboxKeyboardNav({
    open,
    itemCount: filteredCountries.length,
    onSelect: (index) => {
      const selected = filteredCountries[index];
      if (selected) {
        onChange(selected.code);
        setOpen(false);
        setSearch('');
      }
    },
    onClose: () => setOpen(false),
    resetOn: [filteredCountries],
  });

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch('');
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-label={
            selectedCountry ? `${selectedCountry.name} (${selectedCountry.code})` : placeholder
          }
          disabled={disabled}
          className={`flex h-9 w-full items-center justify-between rounded-md border bg-background px-3 py-1.5 text-xs shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${
            invalid ? 'border-destructive' : 'border-border'
          }`}
        >
          <span
            className={`truncate text-left ${
              selectedCountry ? 'text-foreground' : 'text-muted-foreground'
            }`}
          >
            {selectedCountry ? `${selectedCountry.name} (${selectedCountry.code})` : placeholder}
          </span>
          <ChevronsUpDown className="ml-2 size-3.5 shrink-0 text-muted-foreground opacity-70" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        hideClose
        className="w-[var(--radix-popover-trigger-width)] min-w-[16rem] max-w-[22rem] p-2 shadow-lg z-[60]"
        onWheel={(e) => e.stopPropagation()}
      >
        <SearchInput
          value={search}
          onValueChange={setSearch}
          onKeyDown={handleKeyDown}
          placeholder={searchPlaceholder}
          className="mb-2"
          inputClassName="h-8 text-xs"
          autoFocus
        />
        <div
          ref={listboxRef}
          role="listbox"
          className="max-h-56 overflow-y-auto space-y-0.5 pr-1"
          onWheel={(e) => e.stopPropagation()}
        >
          {filteredCountries.length === 0 ? (
            <div className="py-4 text-center text-xs text-muted-foreground">{emptyText}</div>
          ) : (
            filteredCountries.map((c, index) => {
              const isSelected = c.code.toLowerCase() === (value ?? '').toLowerCase();
              const { onMouseEnter, isHighlighted } = getOptionProps(index);
              return (
                <div
                  key={c.code}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={onMouseEnter}
                  onClick={() => {
                    onChange(c.code);
                    setOpen(false);
                    setSearch('');
                  }}
                  className={`flex items-center justify-between px-2 py-1.5 rounded text-xs cursor-pointer select-none transition-colors ${
                    isHighlighted ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'
                  } ${isSelected ? 'font-medium' : ''}`}
                >
                  <span className="truncate">
                    {c.name} <span className="text-muted-foreground font-mono">({c.code})</span>
                  </span>
                  {isSelected && <Check className="ml-2 size-3.5 shrink-0 text-primary" />}
                </div>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
