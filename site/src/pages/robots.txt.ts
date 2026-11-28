// Everything is open to search engines and to language models' crawlers; the sitemap says where the pages are,
// and llms.txt where their Markdown is.
import type { APIRoute } from 'astro';
import { url } from '../lib/url';

export const GET: APIRoute = ({ site }) =>
  new Response(`# For language models: ${new URL(url('llms.txt'), site)}\nUser-agent: *\nAllow: /\n\nSitemap: ${new URL(url('sitemap.xml'), site)}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
