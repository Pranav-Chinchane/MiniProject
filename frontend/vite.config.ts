import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The browser only talks to the Vite origin; /api is forwarded to E4 (no CORS needed).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8000', changeOrigin: false },
    },
  },
});
