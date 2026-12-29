import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const ENGINE = process.env.STUDIO_ENGINE_URL || 'http://127.0.0.1:4100';
const engineProxy = {
  target: ENGINE,
  changeOrigin: true,
  // The engine refuses cross-origin writes; this dev hop is same-machine, so present the request as same-origin.
  configure: (proxy: { on: (ev: string, cb: (req: { setHeader: (k: string, v: string) => void }, incoming: { headers: Record<string, string | undefined> }) => void) => void }) => {
    proxy.on('proxyReq', (proxyReq, incoming) => {
      if (incoming.headers.origin) proxyReq.setHeader('origin', ENGINE);
    });
  },
};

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
    // In development the studio engine (npm run studio) runs on 4100. In production the engine serves this build itself.
    proxy: {
      '/api': engineProxy,
      '/media': engineProxy,
      '/assets-media': engineProxy,
      '/libmedia': engineProxy,
      '/caption-fonts': engineProxy,
      '/preview': engineProxy,
    },
  },
});
