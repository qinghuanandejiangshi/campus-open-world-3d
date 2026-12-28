import { defineConfig } from 'vite';

const DEV_WS_TARGET = process.env.VITE_DEV_WS_PROXY || 'http://127.0.0.1:18081';

export default defineConfig({
  server: {
    port: 5173,
    host: '127.0.0.1',
    proxy: {
      '/ws': {
        target: DEV_WS_TARGET,
        ws: true,
        changeOrigin: true,
      },
    },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('node_modules/@dimforge/rapier3d-compat')) return 'rapier';
        },
      },
    },
  },
});
