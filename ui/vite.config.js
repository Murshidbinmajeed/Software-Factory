import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// `npm run build` writes the finished page into orchestrator/static, which the
// Python server serves. Nothing here is needed to run the platform, only to
// change the UI.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // "@/..." is src/..., which is how the shadcn/ui components import each other.
  resolve: { alias: { '@': path.resolve(path.dirname(fileURLToPath(import.meta.url)), './src') } },
  base: './',
  build: {
    outDir: '../orchestrator/static',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
  },
  server: {
    // `npm run dev` gives live reload; API calls go on to the Python server.
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8765',
        changeOrigin: true,
        // The Python server refuses requests that carry another site's Origin.
        configure: proxy => proxy.on('proxyReq', req => req.removeHeader('origin')),
      },
    },
  },
});
