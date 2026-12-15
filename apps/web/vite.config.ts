import { cpSync, createReadStream, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { BRAND } from '../../packages/shared/src/brand';

const dataDir = resolve(import.meta.dirname, '../../packages/bible-data');
const bibleVersion: string = JSON.parse(readFileSync(resolve(dataDir, 'manifest.json'), 'utf8')).version;

/** Serves packages/bible-data at /bible/<version>/ in dev and copies it into the build. */
function bibleData(): Plugin {
  const prefix = `/bible/${bibleVersion}/`;
  return {
    name: 'bible-data',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]!;
        if (!url.startsWith(prefix)) return next();
        const file = resolve(dataDir, url.slice(prefix.length));
        if (!file.startsWith(dataDir) || !existsSync(file)) {
          res.statusCode = 404;
          return res.end();
        }
        res.setHeader('Content-Type', 'application/json');
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      const out = resolve(import.meta.dirname, 'dist/bible', bibleVersion);
      for (const t of ['KJV', 'ASV', 'WEB', 'BSB']) cpSync(resolve(dataDir, t), resolve(out, t), { recursive: true });
      cpSync(resolve(dataDir, 'manifest.json'), resolve(out, 'manifest.json'));
    },
  };
}

function brandHtml(): Plugin {
  return {
    name: 'brand-html',
    transformIndexHtml: (html) => html.replaceAll('%APP_NAME%', BRAND.name).replaceAll('%THEME_COLOR%', BRAND.themeColor).replaceAll('%APP_DESCRIPTION%', BRAND.description),
  };
}

export default defineConfig({
  resolve: { alias: { '@app/shared': resolve(import.meta.dirname, '../../packages/shared/src/index.ts'), '@': resolve(import.meta.dirname, 'src') } },
  define: { __BIBLE_VERSION__: JSON.stringify(bibleVersion) },
  plugins: [
    react(),
    tailwindcss(),
    bibleData(),
    brandHtml(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      injectManifest: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'], globIgnores: ['bible/**'], maximumFileSizeToCacheInBytes: 4_000_000 },
      manifest: {
        name: BRAND.name,
        short_name: BRAND.shortName,
        description: BRAND.description,
        theme_color: BRAND.themeColor,
        background_color: BRAND.backgroundColor,
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
        categories: ['lifestyle', 'books', 'social'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'Log reading', short_name: 'Log', url: '/log', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
          { name: 'Read', short_name: 'Read', url: '/read', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        // Keep the large, rarely-changing libraries in their own files so app updates do not re-download them.
        manualChunks(id: string) {
          if (id.includes('node_modules/@firebase/firestore') || id.includes('node_modules/firebase/firestore')) return 'firestore';
          if (id.includes('node_modules/@firebase') || id.includes('node_modules/firebase')) return 'firebase';
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'react';
          return undefined;
        },
      },
    },
  },
  server: { port: 5173, strictPort: true },
});
