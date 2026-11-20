'use client';

import { useEffect, useState, useCallback } from 'react';

export type Theme = 'system' | 'light' | 'dark';

const THEME_STORAGE_KEY = 'sn-theme';
const THEME_CHANGE_EVENT = 'sn-theme-change';

function isTheme(val: unknown): val is Theme {
  return val === 'light' || val === 'dark' || val === 'system';
}

function getSystemIsDark(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyThemeToDocument(targetTheme: Theme) {
  if (typeof document === 'undefined') return;
  const isDark = targetTheme === 'dark' || (targetTheme === 'system' && getSystemIsDark());

  if (isDark) {
    document.documentElement.classList.add('dark');
    document.documentElement.style.colorScheme = 'dark';
  } else {
    document.documentElement.classList.remove('dark');
    document.documentElement.style.colorScheme = 'light';
  }
}

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>('system');
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    try {
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      if (isTheme(stored)) {
        setThemeState(stored);
        applyThemeToDocument(stored);
      } else {
        applyThemeToDocument('system');
      }
    } catch {
      // localStorage disabled or not available
    }
  }, []);

  // Listen for storage events (cross-tab sync) and local custom events (same-page sync)
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY) {
        const next = isTheme(e.newValue) ? e.newValue : 'system';
        setThemeState(next);
        applyThemeToDocument(next);
      }
    };

    const handleLocalChange = (e: Event) => {
      const detail = (e as CustomEvent<Theme>).detail;
      if (isTheme(detail)) {
        setThemeState(detail);
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener(THEME_CHANGE_EVENT, handleLocalChange);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(THEME_CHANGE_EVENT, handleLocalChange);
    };
  }, []);

  const setTheme = useCallback((newTheme: Theme) => {
    setThemeState(newTheme);
    try {
      if (newTheme === 'system') {
        localStorage.removeItem(THEME_STORAGE_KEY);
      } else {
        localStorage.setItem(THEME_STORAGE_KEY, newTheme);
      }
    } catch {
      // localStorage disabled
    }

    applyThemeToDocument(newTheme);

    // Notify other hook instances on the same page
    window.dispatchEvent(new CustomEvent<Theme>(THEME_CHANGE_EVENT, { detail: newTheme }));
  }, []);

  // System media query live listener
  useEffect(() => {
    if (theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = (e: MediaQueryListEvent) => {
      if (e.matches) {
        document.documentElement.classList.add('dark');
        document.documentElement.style.colorScheme = 'dark';
      } else {
        document.documentElement.classList.remove('dark');
        document.documentElement.style.colorScheme = 'light';
      }
    };
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }, [theme]);

  return { theme: mounted ? theme : 'system', setTheme, mounted };
}
