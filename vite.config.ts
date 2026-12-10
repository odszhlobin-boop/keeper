import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Версия берётся из package.json, отметка сборки — дата её создания. */
const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8'));

/** Пишем dist/version.json: сервер отдаёт его в /version. */
function versionFile(): Plugin {
  return {
    name: 'keeper-version-file',
    apply: 'build',
    closeBundle() {
      const outDir = path.resolve(__dirname, 'dist');
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(
        path.join(outDir, 'version.json'),
        JSON.stringify({ version: pkg.version, builtAt: new Date().toISOString() }, null, 2),
      );
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const basePath = env.BASE_PATH || '/';
  const apiPort = env.PORT || '8444';
  const proxyPrefix = `${basePath.replace(/\/$/, '')}/api`;

  return {
    base: basePath,
    plugins: [react(), versionFile()],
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
