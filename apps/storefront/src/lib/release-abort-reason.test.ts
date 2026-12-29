// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { releaseAbortReasons } from './release-abort-reason';

function controller(): AbortController {
  const c = new AbortController();
  releaseAbortReasons(c);
  return c;
}

/** An Error that tells whether its stack was read. */
function watched(): { error: Error; read: ReturnType<typeof vi.fn> } {
  const error = new Error('done');
  const read = vi.fn(() => 'stack');
  Object.defineProperty(error, 'stack', { get: read });
  return { error, read };
}

describe('releaseAbortReasons (RV-12)', () => {
  it('reads the stack of the reason once the signal is aborted', () => {
    const { error, read } = watched();
    const c = controller();
    c.abort(error);
    expect(c.signal.reason).toBe(error);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('an abort without a reason, or with a plain value, works as before', () => {
    const plain = controller();
    plain.abort();
    expect(plain.signal.reason).toMatchObject({ name: 'AbortError' });
    const text = controller();
    text.abort('gone');
    expect(text.signal.reason).toBe('gone');
  });

  it('a second abort keeps the first reason', () => {
    const c = controller();
    c.abort('first');
    c.abort('second');
    expect(c.signal.reason).toBe('first');
  });
});
