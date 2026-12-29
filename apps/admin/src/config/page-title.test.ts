import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import messages from '../../messages/en/admin.json';

const APP = join(process.cwd(), 'src/app');
// A plain 404 on purpose: a title would give the back office away.
const NO_TITLE = ['[locale]/page.tsx'];

function textAt(key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        typeof node === 'object' && node !== null
          ? Object.entries(node).find(([k]) => k === part)?.[1]
          : undefined,
      messages,
    );
}

describe('Page titles (RV-48)', () => {
  const pages = readdirSync(APP, { recursive: true, encoding: 'utf8' }).filter((f) =>
    f.endsWith('page.tsx'),
  );

  it('every page sets a title, and its text exists', () => {
    const problems = pages.filter((file) => {
      if (NO_TITLE.includes(file)) return false;
      const source = readFileSync(join(APP, file), 'utf8');
      const key = /generateMetadata = pageTitle\('([^']+)'\)/.exec(source)?.[1];
      if (key) return typeof textAt(key) !== 'string';
      return !/(function generateMetadata|const metadata)/.test(source);
    });
    expect(pages.length).toBeGreaterThan(20);
    expect(problems).toEqual([]);
  });
});
