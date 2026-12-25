'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '@/features/theme/use-theme';

/** Light / dark button in the header; same stored choice as every other theme control. */
export function AisleThemeToggle() {
  const t = useTranslations('catalog.redesign.theme');
  const { theme, setTheme, mounted } = useTheme();
  const [dark, setDark] = useState(false);

  // "System" follows the device, so read what is on screen.
  useEffect(() => {
    if (mounted) setDark(document.documentElement.classList.contains('dark'));
  }, [mounted, theme]);

  function toggle() {
    setTheme(dark ? 'light' : 'dark');
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={t(dark ? 'toLight' : 'toDark')}
      title={t(dark ? 'light' : 'dark')}
      className="aisle-ic"
    >
      {dark ? (
        <Sun className="size-5" aria-hidden="true" />
      ) : (
        <Moon className="size-5" aria-hidden="true" />
      )}
    </button>
  );
}
