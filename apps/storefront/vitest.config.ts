import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Same shape as apps/admin: the `@/*` alias Next resolves via tsconfig `paths`,
// and the automatic JSX runtime (tsconfig keeps `jsx: "preserve"` for Next's own
// compiler, which Vite would otherwise leave untransformed → "React is not defined").
// Specs here render to static markup, so the default node environment is enough.
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  esbuild: {
    jsx: 'automatic',
  },
  test: {
    environment: 'jsdom',
    exclude: ['**/node_modules/**', '**/.next/**'],
  },
});
