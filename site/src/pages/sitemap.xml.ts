// The site's pages, for search engines: the landing, the playground and each page of the documentation.
import type { APIRoute } from 'astro';
import { docPages } from '../lib/docs';
import { url } from '../lib/url';

export const GET: APIRoute = async ({ site }) => {
  const paths = ['', 'playground/', ...(await docPages()).map((p) => `docs/${p.id}/`)];
  const urls = paths.map((p) => `  <url><loc>${new URL(url(p), site)}</loc></url>`).join('\n');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
