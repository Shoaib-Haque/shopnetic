import { describe, expect, it } from 'vitest';
import { processNotificationDispatchJob } from './notification-dispatch-processor.js';

describe('web-push real ESM import', () => {
  it('loads notification-dispatch-processor against the real web-push module without default export errors', () => {
    expect(typeof processNotificationDispatchJob).toBe('function');
  });
});
