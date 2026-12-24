import { cpSync, createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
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

/** Where the site lives, for the few places that need a whole address. From the deploy settings, or the Firebase project. */
function siteOrigin(): string {
  const set = (process.env.APP_URL ?? '').trim().replace(/\/$/, '');
  if (set) return set;
  try {
    const { projectId } = JSON.parse(process.env.VITE_FIREBASE_CONFIG ?? '{}') as { projectId?: string };
    if (projectId) return `https://${projectId}.web.app`;
  } catch {
    /* no config: a local build */
  }
  return '';
}

interface LinkPreview {
  title: string;
  description: string;
  /** Under apps/web/public/og, 1200 by 630. Made by `npm run gen:og`. */
  image: string;
  alt: string;
}
const HOME_PREVIEW: LinkPreview = { title: `${BRAND.name}: keep each other in the Word`, description: BRAND.description, image: 'home.png', alt: `${BRAND.name}. Keep each other in the Word.` };
/** Messaging apps read this without running the app, so it cannot name the group. The message sent with the link does. */
const INVITE_PREVIEW: LinkPreview = { title: 'You’re invited to read the Bible together', description: `Open the invitation to see who it is from. ${BRAND.name} is free: log your time in the Word and see that your people have been in it too.`, image: 'invite.png', alt: 'You are invited to read the Bible together.' };

const attr = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
function previewTags(p: LinkPreview): string {
  const image = `${siteOrigin()}/og/${p.image}`;
  const tags: [string, string, string][] = [
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', BRAND.name],
    ['property', 'og:title', p.title],
    ['property', 'og:description', p.description],
    ['property', 'og:image', image],
    ['property', 'og:image:width', '1200'],
    ['property', 'og:image:height', '630'],
    ['property', 'og:image:alt', p.alt],
    ['name', 'twitter:card', 'summary_large_image'],
  ];
  return `<!--preview:start-->${tags.map(([k, n, v]) => `<meta ${k}="${n}" content="${attr(v)}" />`).join('')}<!--preview:end-->`;
}

/**
 * Fills in the name and the link preview. Invitation links (`/join/…`) are served `join.html` by a hosting rewrite: the
 * same app with a preview that says it is an invitation, so nothing has to run on a server to produce it.
 */
function brandHtml(): Plugin {
  let outDir = 'dist';
  return {
    name: 'brand-html',
    enforce: 'post',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    transformIndexHtml: (html) => html.replaceAll('%APP_NAME%', BRAND.name).replaceAll('%THEME_COLOR%', BRAND.themeColor).replaceAll('%APP_DESCRIPTION%', BRAND.description).replace('<!--preview-->', previewTags(HOME_PREVIEW)),
    closeBundle: {
      order: 'post',
      sequential: true,
      handler() {
        const index = readFileSync(resolve(outDir, 'index.html'), 'utf8');
        const join = index.replace(/<!--preview:start-->.*<!--preview:end-->/s, () => `${previewTags(INVITE_PREVIEW)}<meta name="robots" content="noindex" />`);
        if (join === index) throw new Error('join.html: the link preview was not found in index.html');
        writeFileSync(resolve(outDir, 'join.html'), join);
      },
    },
  };
}

export default defineConfig({
  resolve: { alias: { '@app/shared': resolve(import.meta.dirname, '../../packages/shared/src/index.ts'), '@': resolve(import.meta.dirname, 'src') } },
  // The commit a build came from, so that a fault reported from it can be traced to the code. Set by GitHub Actions.
  define: { __BIBLE_VERSION__: JSON.stringify(bibleVersion), __APP_VERSION__: JSON.stringify((process.env.GITHUB_SHA ?? 'local').slice(0, 7)) },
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
      injectManifest: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'], globIgnores: ['bible/**', 'og/**', 'join.html'], maximumFileSizeToCacheInBytes: 4_000_000 },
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
