import { defineConfig } from 'vite';

// The web app lives in src/web and builds into dist/ (served by Cloudflare Static Assets).
// Built JS/CSS go under /_app/, a path that can never clash with /:owner/:repo report URLs
// (GitHub logins cannot start with "_").
export default defineConfig({
  root: 'src/web',
  publicDir: 'public',
  oxc: {
    jsx: { runtime: 'automatic', importSource: 'preact' },
  },
  resolve: {
    alias: {
      react: 'preact/compat',
      'react-dom': 'preact/compat',
    },
  },
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    // Must equal ASSETS_DIR in src/engine/repo.ts (test/scripts/config.test.ts checks this).
    assetsDir: '_app',
    target: 'es2022',
    sourcemap: true,
  },
});
