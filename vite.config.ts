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

export default defineConfig(async ({ mode }) => {
  // `npm run phone`: a phone on the same network can only use its mic over HTTPS.
  const phone = mode === 'phone';
  return {
    base: '/voice-meter/',
    plugins: [react(), contentSecurityPolicy, phone && (await import('@vitejs/plugin-basic-ssl')).default()],
    server: {
      host: phone, // otherwise localhost only
      // Others on the network can ask for files, so keep these from them. A list replaces Vite's own, repeated first.
      fs: phone
        ? { deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', '**/.superpowers/**', '**/docs/**', '*.wav', 'voice-clip-*.json'] }
        : {},
    },
    // Only the worker imports these, so Vite would find them at the first Start and reload the page under it.
    optimizeDeps: { include: ['fft.js', 'pitchy'] },
  };
});
