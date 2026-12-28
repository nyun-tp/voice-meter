import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Build only: the dev server needs inline scripts and a websocket.
const contentSecurityPolicy: Plugin = {
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content: "default-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self'; media-src 'self' blob:",
      },
      injectTo: 'head-prepend',
    },
  ],
};

export default defineConfig({
  base: '/voice-meter/',
  plugins: [react(), contentSecurityPolicy],
});
