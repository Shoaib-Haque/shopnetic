import { test as base, expect } from '@playwright/test';
import { loadE2eEnv, type E2eEnv } from '../config/env.js';

interface E2eFixtures {
  e2eEnv: E2eEnv;
}

export const test = base.extend<E2eFixtures>({
  // eslint-disable-next-line no-empty-pattern
  e2eEnv: async ({}, use) => {
    await use(loadE2eEnv());
  },
});

export { expect };
