import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  worker: { format: 'es' },
  // Only workers import these; naming them avoids a page reload on the first development start.
  optimizeDeps: { include: ['quickjs-emscripten-core', '@jitl/quickjs-singlefile-mjs-release-sync'] },
  build: { outDir: 'dist', target: 'es2023', chunkSizeWarningLimit: 3000 },
  server: { port: 5173, strictPort: true },
  test: { include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'], environment: 'node', testTimeout: 20_000 },
});
