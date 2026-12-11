import { describe, expect, it } from 'vitest';
import { changedMindReturnable } from './returnable.js';

describe('changedMindReturnable (RT-T4)', () => {
  it('defaults to true when root and ancestors are null and offer is true', () => {
    expect(
      changedMindReturnable([{ changedMindReturnable: null }, { changedMindReturnable: null }], {
        changedMindReturnable: true,
      }),
    ).toBe(true);
  });

  it('inherits false from grandparent when parent and child are null', () => {
    expect(
      changedMindReturnable(
        [
          { changedMindReturnable: false }, // grandparent
          { changedMindReturnable: null }, // parent
          { changedMindReturnable: null }, // child
        ],
        { changedMindReturnable: true },
      ),
    ).toBe(false);
  });

  it('allows child category to override an ancestor false to true', () => {
    expect(
      changedMindReturnable(
        [
          { changedMindReturnable: false }, // grandparent
          { changedMindReturnable: true }, // child override
        ],
        { changedMindReturnable: true },
      ),
    ).toBe(true);
  });

  it('returns false when offer disallows changed-mind returns even if category allows', () => {
    expect(
      changedMindReturnable([{ changedMindReturnable: true }], { changedMindReturnable: false }),
    ).toBe(false);
  });
});
