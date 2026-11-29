import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const basePath = env.BASE_PATH || '/';
  const apiPort = env.PORT || '8444';
  const proxyPrefix = `${basePath.replace(/\/$/, '')}/api`;

  return {
    base: basePath,
    plugins: [react()],
    server: {
      port: 3000,
      proxy: {
        [proxyPrefix]: {
          target: `http://127.0.0.1:${apiPort}`,
          changeOrigin: true,
        },
      },
    },
    build: {
      target: 'es2020',
      outDir: 'dist',
      sourcemap: false,
    },
  };
});
