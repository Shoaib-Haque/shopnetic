'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronDown, Menu } from 'lucide-react';
import { aisleClassName } from '../aisle-palette';
import { departmentOfPath, type DepartmentMenu } from '../department-menu';

/** A resting mouse opens the menu; a mouse passing by does not. */
const HOVER_OPEN_MS = 160;
const HOVER_CLOSE_MS = 260;
/** Subcategories per column; the rest are one click away on the department page. */
const MAX_CHILDREN = 8;

/**
 * The department row hides on the way down and returns on the way up. The state sits on <html>,
 * because the sticky filter bar and product stage below the header move with it.
 */
function useHideOnScroll(onHide: () => void) {
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    const show = () => root.removeAttribute('data-aisle-nav');
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) < 8) return;
      const hide = y > last && y > 160;
      last = y;
      if (!hide) return show();
      // Never slide away under keyboard focus.
      if (navRef.current?.querySelector(':focus-visible')) return;
      root.setAttribute('data-aisle-nav', 'hidden');
      onHide();
    };
    const nav = navRef.current;
    window.addEventListener('scroll', onScroll, { passive: true });
    nav?.addEventListener('focusin', show);
    return () => {
      window.removeEventListener('scroll', onScroll);
      nav?.removeEventListener('focusin', show);
      show();
    };
  }, [onHide]);
  return navRef;
}

interface AisleNavProps {
  locale: string;
  menu: DepartmentMenu;
  /** A running flash sale; without one there is no link (SR-D10). */
  flashHref: string | null;
}

/**
 * Department row and the "All departments" menu (plan/54 SR-D19, SR-T25). The menu is always in the
 * HTML, so search engines see every department link.
 */
export function AisleNav({ locale, menu, flashHref }: AisleNavProps) {
  const t = useTranslations('common.header');
  const pathname = usePathname();
  const current = departmentOfPath(pathname);
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const openedByHoverAt = useRef(0);

  const set = useCallback((next: boolean) => {
    window.clearTimeout(timer.current);
    setOpen(next);
  }, []);
  const close = useCallback(() => set(false), [set]);
  const navRef = useHideOnScroll(close);

  useEffect(() => close(), [pathname, close]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (!open) return;
    const inside = (target: EventTarget | null) =>
      target instanceof Node &&
      (panelRef.current?.contains(target) || buttonRef.current?.contains(target));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      close();
      buttonRef.current?.focus();
    };
    const onOutside = (e: Event) => {
      if (!inside(e.target)) close();
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
    };
  }, [open, close]);

  const onButtonEnter = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    window.clearTimeout(timer.current);
    if (open) return;
    timer.current = window.setTimeout(() => {
      openedByHoverAt.current = Date.now();
      setOpen(true);
    }, HOVER_OPEN_MS);
  };
  const onLeave = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), HOVER_CLOSE_MS);
  };
  // A click right after the menu opened by itself means "open", not "close".
  const onButtonClick = () => set(!open || Date.now() - openedByHoverAt.current < 500);

  const count = (n: number | undefined) =>
    n === undefined ? null : (
      <small>
        <span aria-hidden="true">{n}</span>
        <span className="sr-only">{t('productCount', { count: n })}</span>
      </small>
    );

  return (
    <nav ref={navRef} aria-label={t('categoryNav')} className="aisle-nav">
      <div className="aisle-nav-strip">
        <button
          ref={buttonRef}
          type="button"
          className="aisle-all"
          aria-expanded={open}
          aria-controls="aisle-departments"
          onClick={onButtonClick}
          onPointerEnter={onButtonEnter}
          onPointerLeave={onLeave}
        >
          <Menu className="size-4" aria-hidden="true" />
          {t('departmentsMenu')}
          <ChevronDown className="size-4" aria-hidden="true" />
        </button>
        {menu.featured.map((d) => (
          <Link
            key={d.slug}
            href={`/${locale}/c/${d.slug}`}
            className={aisleClassName(d.token)}
            aria-current={current === d.slug ? 'page' : undefined}
          >
            {d.name}
          </Link>
        ))}
        {flashHref ? (
          <Link href={flashHref} className="aisle-nav-plain">
            {t('flashSale')}
          </Link>
        ) : null}
        <Link href={`/${locale}/search?sortBy=newest`} className="aisle-nav-plain">
          {t('newArrivals')}
        </Link>
        <Link
          href={`/${locale}/search?sortBy=price_asc&inStockOnly=true`}
          className="aisle-nav-plain"
        >
          {t('topDeals')}
        </Link>
        <Link
          href={`/${locale}/brands`}
          className="aisle-nav-plain"
          aria-current={pathname === `/${locale}/brands` ? 'page' : undefined}
        >
          {t('brands')}
        </Link>
      </div>

      <div
        ref={panelRef}
        id="aisle-departments"
        className="aisle-mega"
        hidden={!open}
        onPointerEnter={() => window.clearTimeout(timer.current)}
        onPointerLeave={onLeave}
        onClick={(e) => {
          if (e.target instanceof Element && e.target.closest('a')) close();
        }}
      >
        <div className="aisle-mega-cols">
          {menu.featured.map((d) => (
            <section key={d.slug} className={aisleClassName(d.token)}>
              <Link href={`/${locale}/c/${d.slug}`} className="aisle-mega-title">
                {d.name}
              </Link>
              <ul>
                {d.children.slice(0, MAX_CHILDREN).map((c) => (
                  <li key={c.slug}>
                    <Link href={`/${locale}/c/${d.slug}/${c.slug}`}>
                      {c.name} {count(c.count)}
                    </Link>
                  </li>
                ))}
                {d.children.length > MAX_CHILDREN ? (
                  <li>
                    <Link href={`/${locale}/c/${d.slug}`}>{t('seeAllIn', { name: d.name })}</Link>
                  </li>
                ) : null}
              </ul>
              {d.imageUrl ? <img src={d.imageUrl} alt="" loading="lazy" /> : null}
            </section>
          ))}
        </div>
        <div className="aisle-mega-rest">
          {menu.more.length > 0 ? <b>{t('moreDepartments')}</b> : null}
          {menu.more.map((d) => (
            <Link key={d.slug} href={`/${locale}/c/${d.slug}`} className="max-w-60 truncate">
              {d.name}
            </Link>
          ))}
          <span className="ml-auto flex flex-wrap gap-x-6 gap-y-2">
            <Link href={`/${locale}/departments`} className="aisle-tx">
              {t('departmentsMenu')}
            </Link>
            <Link href={`/${locale}/search`} className="aisle-tx">
              {t('allProducts')}
            </Link>
            <Link href={`/${locale}/brands`} className="aisle-tx">
              {t('allBrands')}
            </Link>
          </span>
        </div>
      </div>
    </nav>
  );
}
