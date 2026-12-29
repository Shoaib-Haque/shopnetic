// Tests for Surface, SectionHeader, Kbd, Monogram, Reveal, EmptyState
// moved to packages/ui/src/components/ui-primitives.test.tsx (plan/40 section 4.10).
// Keep a minimal re-export check here so Vitest does not fail on an empty suite (RV-132).
import { describe, expect, it } from 'vitest';
import { EmptyState, Kbd, Monogram, Reveal, SectionHeader, Surface } from '@shopnetic/ui';

describe('ui-primitives (moved to @shopnetic/ui)', () => {
  it('exports the shared primitives used by storefront', () => {
    expect(Surface).toBeDefined();
    expect(SectionHeader).toBeDefined();
    expect(Kbd).toBeDefined();
    expect(Monogram).toBeDefined();
    expect(Reveal).toBeDefined();
    expect(EmptyState).toBeDefined();
  });
});
