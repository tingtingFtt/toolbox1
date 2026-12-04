import googleOAuthConfig from './google-oauth.config.json';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => ({
  define: { __GOOGLE_CLIENT_ID__: JSON.stringify(process.env.VITE_GOOGLE_CLIENT_ID || loadEnv(mode, process.cwd(), 'VITE_').VITE_GOOGLE_CLIENT_ID || googleOAuthConfig.clientId || ''), __GOOGLE_AUTH_BASE_URL__: JSON.stringify(process.env.VITE_GOOGLE_AUTH_BASE_URL || loadEnv(mode, process.cwd(), 'VITE_').VITE_GOOGLE_AUTH_BASE_URL || '') },
  plugins: [react(), tailwindcss(), viteSingleFile()],
  server: {
    port: 3000,
    strictPort: true,
    host: '0.0.0.0',
  },
}));
