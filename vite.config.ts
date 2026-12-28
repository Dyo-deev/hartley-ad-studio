import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base keeps every asset working at a GitHub Pages project URL.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    sourcemap: false,
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
  },
});
