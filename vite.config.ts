import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { saveClips } from './assets-plugin.ts';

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

export default defineConfig(async ({ mode }) => {
  // `npm run phone`: a phone on the same network can only use its mic over HTTPS.
  const phone = mode === 'phone';
  return {
    base: '/voice-meter/',
    plugins: [react(), contentSecurityPolicy, saveClips, phone && (await import('@vitejs/plugin-basic-ssl')).default()],
    server: {
      host: phone, // otherwise localhost only
      // Vite would hand a saved clip to other pages on this computer, and in phone mode others on the network can
      // ask for files. A list replaces Vite's own, repeated first.
      fs: {
        deny: [
          ...['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', 'voice-clip-*'],
          ...(phone ? ['**/.superpowers/**', '**/docs/**', '*.wav'] : []),
        ],
      },
    },
    // Only the worker imports this, so Vite would find it at the first Start and reload the page under it.
    optimizeDeps: { include: ['pitchy'] },
  };
});
