import { defineConfig } from 'vite';

// The styled-subtitle engine (JASSUB) as its own modern bundle in dist/styled/, beside the ES5 page that loads it at
// run time inside the Android app only. Not library mode: that would inline the worker and the multi-MB .wasm files as
// data: URLs; a plain build emits them as files next to engine.js, found by relative URL. No legacy plugin here.
export default defineConfig({
  base: './',
  publicDir: false,
  worker: { format: 'es' },
  build: {
    outDir: 'dist/styled',
    emptyOutDir: false,
    target: 'es2020',
    assetsDir: '',
    assetsInlineLimit: 0,
    modulePreload: false,
    rollupOptions: {
      input: 'styled/engine.ts',
      output: { entryFileNames: 'engine.js' },
    },
  },
});
