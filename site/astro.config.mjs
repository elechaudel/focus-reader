// The package's own site (landing, documentation, playground), built with its Astro integration and component,
// from the sources beside it. Netlify serves it at focus-reader.elchdl.com (netlify.toml, which sets SITE_URL, its
// address); SITE_BASE is the path it sits under, for a host that puts it in a folder (`/` by default).
import { defineConfig } from 'astro/config';
import { satteri } from '@astrojs/markdown-satteri';
import focusReader from '../astro/index.ts';
import { readPage } from './server/read-page.ts';

/**
 * The playground's "read a link" while developing: the function Netlify runs in production
 * (netlify/functions/read.mts), served by Vite at the same address.
 */
const readApi = {
  name: 'read-api',
  configureServer: (server) => void server.middlewares.use('/api/read', serveRead),
  configurePreviewServer: (server) => void server.middlewares.use('/api/read', serveRead),
};
async function serveRead(req, res) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(name, value);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks);
  const response = await readPage(new Request(new URL(req.originalUrl ?? req.url, `http://${req.headers.host}`), { method: req.method, headers, body }));
  res.statusCode = response.status;
  response.headers.forEach((value, name) => res.setHeader(name, value));
  res.end(Buffer.from(await response.arrayBuffer()));
}

/**
 * Links to other sites open in a new tab, in the documentation's Markdown as in the pages (where the templates
 * write it themselves). Astro's Markdown runs on Sätteri, so this is a Sätteri hast plugin, as on elchdl.
 */
const externalLinks = {
  name: 'external-links',
  element: {
    filter: ['a'],
    visit(node, ctx) {
      if (!/^https?:\/\//i.test(node.properties?.href ?? '')) return;
      ctx.setProperty(node, 'target', '_blank');
      ctx.setProperty(node, 'rel', ['noopener']);
    },
  },
};

export default defineConfig({
  // its address, for canonical links, the sitemap and the picture of a shared link
  site: process.env.SITE_URL ?? 'https://focus-reader.elchdl.com',
  base: process.env.SITE_BASE ?? '/',
  outDir: './dist',
  trailingSlash: 'always',
  integrations: [
    focusReader({
      // every reader on the site starts as its page says, whatever was set on another page
      persist: false,
      // the site's tokens (elchdl's, src/styles/tokens.css): they turn with the theme, so one set does for both
      theme: {
        light: {
          paper: 'var(--color-paper)',
          ink: 'var(--color-ink)',
          muted: 'var(--color-text-muted)',
          faint: 'var(--color-text-faint)',
          rule: 'var(--color-rule)',
          accent: 'var(--color-citron)',
          accentText: 'var(--color-text-citron)',
          onInk: 'var(--color-paper)',
        },
        fonts: { text: 'var(--font-figtree)', label: 'var(--font-dm-mono)', figure: 'var(--font-dm-mono)' },
      },
    }),
  ],
  markdown: {
    processor: satteri({ hastPlugins: [externalLinks] }),
    // code takes its colours from the tokens (base.css, .astro-code)
    shikiConfig: { theme: 'css-variables' },
  },
  vite: {
    plugins: [readApi],
    // the package's sources are beside the site, outside its root
    server: { fs: { allow: ['..'] } },
  },
});
