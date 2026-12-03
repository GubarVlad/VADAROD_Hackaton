import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  const proxy: Record<string, string> = {};
  if (env.VITE_PHOTO_PROXY_TARGET) proxy['/v1/media/recognize-requisites'] = env.VITE_PHOTO_PROXY_TARGET;
  proxy['/v1'] = env.VITE_PHOTO_DEMO_BACKEND || env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:18600';
  return {
    plugins: [react(), tailwindcss()],
    esbuild: { target: 'safari14' },
    build: { target: ['es2020', 'safari14'], cssTarget: 'safari14' },
    server: { port: 5173, host: true, allowedHosts: true, proxy },
    preview: { port: 5173, host: true, allowedHosts: true, proxy },
  };
});
