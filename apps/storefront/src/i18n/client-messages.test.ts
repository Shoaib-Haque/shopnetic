import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLIENT_MESSAGE_PATHS, pickClientMessages } from './client-messages';

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe('pickClientMessages', () => {
  const fullMessages = {
    common: {
      appName: 'Shopnetic',
      tagline: 'Tagline',
      header: {
        homeLabel: 'Shopnetic home',
        searchSubmit: 'Search',
      },
      account: {
        greetingGuest: 'Hello, sign in',
      },
      carousel: {
        prev: 'Previous',
        next: 'Next',
      },
      errorTitle: 'Error',
      errorBody: 'Failed',
      retry: 'Retry',
      footer: {
        copyright: '© 2026',
      },
    },
    auth: {
      signIn: 'Sign in',
      signOut: 'Sign out',
    },
    catalog: {
      rails: {
        newArrivals: 'New Arrivals',
      },
      filter: {
        title: 'Filters',
      },
      sort: {
        label: 'Sort by',
      },
      card: {
        outOfStock: 'Out of stock',
      },
      listing: {
        loadMore: 'Load more',
      },
      search: {
        placeholder: 'Search…',
      },
      pdp: {
        addToCart: 'Add to Cart',
      },
    },
    cart: {
      title: 'Shopping Cart',
    },
  };

  it('picks client namespaces and preserves structure', () => {
    const picked = pickClientMessages(fullMessages);

    // Picked client keys are present
    expect(picked).toHaveProperty('common.header.searchSubmit', 'Search');
    expect(picked).toHaveProperty('common.account.greetingGuest', 'Hello, sign in');
    expect(picked).toHaveProperty('common.carousel.prev', 'Previous');
    expect(picked).toHaveProperty('common.errorTitle', 'Error');
    expect(picked).toHaveProperty('auth.signIn', 'Sign in');
    expect(picked).toHaveProperty('catalog.card.outOfStock', 'Out of stock');
    expect(picked).toHaveProperty('catalog.listing.loadMore', 'Load more');
    expect(picked).toHaveProperty('catalog.search.placeholder', 'Search…');
    expect(picked).toHaveProperty('catalog.pdp.addToCart', 'Add to Cart');
    expect(picked).toHaveProperty('cart.title', 'Shopping Cart');

    // Server-only keys are excluded
    expect(picked).not.toHaveProperty('common.appName');
    expect(picked).not.toHaveProperty('common.footer');
    expect(picked).not.toHaveProperty('catalog.rails');
    expect(picked).not.toHaveProperty('catalog.filter');
    expect(picked).not.toHaveProperty('catalog.sort');
  });

  it('handles empty or missing paths gracefully', () => {
    const picked = pickClientMessages({ foo: { bar: 123 } }, ['foo.baz', 'missing.path']);
    expect(picked).toEqual({});
  });

  it('sends every namespace a client component reads', () => {
    // A client namespace missing from the list renders raw keys in the browser while unit
    // tests, which pass messages straight in, still pass.
    const covered = (ns: string) =>
      CLIENT_MESSAGE_PATHS.some((path) => ns === path || ns.startsWith(`${path}.`)) ||
      CLIENT_MESSAGE_PATHS.some((path) => path.startsWith(`${ns}.`));
    const missing = sourceFiles(SRC)
      .map((file) => readFileSync(file, 'utf8'))
      .filter((code) => /^['"]use client['"]/m.test(code))
      .flatMap((code) => [...code.matchAll(/useTranslations\('([^']+)'\)/g)].map((m) => m[1] ?? ''))
      .filter((ns) => !covered(ns));
    expect([...new Set(missing)]).toEqual([]);
  });
});
