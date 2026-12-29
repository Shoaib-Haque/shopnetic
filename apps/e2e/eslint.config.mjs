import base from '@shopnetic/config/eslint';

export default [
  ...base,
  {
    ignores: ['playwright-report/**', 'test-results/**'],
  },
];
