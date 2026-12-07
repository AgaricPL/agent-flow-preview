import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Built once and committed to dist/web; the board server serves it statically.
export default defineConfig({
  plugins: [react()],
  base: '/',
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    chunkSizeWarningLimit: 3000,
  },
  server: {
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
});
