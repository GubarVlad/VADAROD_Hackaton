import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import legacy from '@vitejs/plugin-legacy';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  const proxy: Record<string, string> = {};
  if (env.VITE_PHOTO_PROXY_TARGET) proxy['/v1/media/recognize-requisites'] = env.VITE_PHOTO_PROXY_TARGET;
  proxy['/v1'] = env.VITE_PHOTO_DEMO_BACKEND || env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:18600';
  return {
    plugins: [react(), legacy({targets: ['iOS >= 12'], modernTargets: ['iOS >= 15'], modernPolyfills: true})],
    css: { postcss: { plugins: [tailwindcss({content: ['./index.html','./src/**/*.{ts,tsx}']}), autoprefixer({overrideBrowserslist:['iOS >= 15']})] } },
    server: { port: 5173, host: true, allowedHosts: true, proxy },
    preview: { host: '0.0.0.0', port: 5173, allowedHosts: ['fifteen-greeter-creative.ngrok-free.dev'], proxy },
  };
});
