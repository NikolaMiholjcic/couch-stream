import { defineConfig } from 'electron-vite';

// @couch/shared is TypeScript source in the monorepo, so it is bundled rather than externalized.
export default defineConfig({
  main: {
    build: {
      externalizeDeps: { exclude: ['@couch/shared'] },
      rollupOptions: { input: { index: 'src/main/index.ts' } },
    },
  },
  preload: {
    build: {
      externalizeDeps: { exclude: ['@couch/shared'] },
      rollupOptions: {
        input: { index: 'src/preload/index.ts', play: 'src/preload/play.ts' },
        // Sandboxed preloads must be CommonJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    build: {
      rollupOptions: { input: { index: 'src/renderer/index.html', play: 'src/renderer/play.html' } },
    },
  },
});
