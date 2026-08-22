import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // Preferred port, but fall through to 5174+ when it is taken. A lingering
    // socket from a previous run would otherwise abort startup outright.
    port: 5173,
    strictPort: false,
    open: false,
    warmup: {
      // Transform the entry graph as soon as the server boots, so the first
      // browser request is served from a warm cache instead of triggering it.
      clientFiles: ['./index.html', './src/main.tsx', './src/ui/App.tsx'],
    },
  },
  optimizeDeps: {
    // Pre-bundle these at startup. Without it Vite discovers them only when the
    // browser asks, then re-optimizes and forces a full reload mid-load; with a
    // dependency as large as three.js that turns into a minutes-long blank page.
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'three',
      'three/examples/jsm/controls/OrbitControls.js',
    ],
  },
  build: {
    chunkSizeWarningLimit: 1200,
  },
});
