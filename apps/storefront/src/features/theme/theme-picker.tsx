'use client';

import { useTranslations } from 'next-intl';
import { Laptop, Moon, Sun } from 'lucide-react';
import { cn } from '@shopnetic/ui';
import { useTheme } from './use-theme';

const OPTIONS = [
  { value: 'system', label: 'themeSystem', icon: Laptop },
  { value: 'light', label: 'themeLight', icon: Sun },
  { value: 'dark', label: 'themeDark', icon: Moon },
] as const;

/** System / Light / Dark, shared by the phone menus of the old and the new look. */
export function ThemePicker() {
  const t = useTranslations('common.account');
  const { theme, setTheme } = useTheme();
  return (
    <div className="flex rounded-control border border-border bg-surface-sunken p-1">
      {OPTIONS.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          onClick={() => setTheme(value)}
          aria-pressed={theme === value}
          className={cn(
            'flex flex-1 items-center justify-center gap-1.5 rounded-sm py-1.5 text-caption font-medium transition-colors',
            theme === value
              ? 'bg-surface text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Icon className="size-3.5" aria-hidden="true" />
          <span>{t(label)}</span>
        </button>
      ))}
    </div>
  );
}
