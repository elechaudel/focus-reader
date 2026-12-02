// The playground's "read a link": a browser cannot fetch another site's page (no CORS), so this fetches it for
// the page and hands its HTML back as JSON. The article is found and turned into Markdown in the browser
// (src/lib/article.ts). Nothing is kept. Runs as a Netlify function (netlify/functions/read.mts) and in
// `astro dev` (astro.config.mjs).
//
// Off unless READ_LINK=on is set, for the build (the playground then shows the form) and for the function.
//
// What keeps it from being a proxy for anything else: only the site's own pages may call it, only public http(s)
// addresses on the default ports are fetched (each redirect checked again), only HTML comes back, capped in size
// and time, and as JSON, so it is never shown as a page of this site.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const MAX_BYTES = 2_000_000;
const TIMEOUT_MS = 10_000;
const MAX_HOPS = 5;
const USER_AGENT = 'Mozilla/5.0 (compatible; ReaderBot/1.0)';

/** What went wrong, for the page to put into words. */
export type ReadFailure = 'bad-request' | 'bad-url' | 'unreachable' | 'timeout' | 'status' | 'not-html' | 'too-large';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
const fail = (status: number, error: ReadFailure, extra: Record<string, unknown> = {}) => json(status, { error, ...extra });

function privateV4(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  );
}

/** An address of this machine or of a private network: never fetched. */
function privateIp(ip: string): boolean {
  if (isIP(ip) === 4) return privateV4(ip);
  const v = ip.toLowerCase();
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return privateV4(mapped[1]);
  // unspecified, loopback, any other IPv4-mapped form, unique local (fc00::/7), link-local (fe80::/10)
  return v === '::' || v === '::1' || v.startsWith('::ffff:') || /^f[cd]/.test(v) || /^fe[89ab]/.test(v);
}

/** A public web address: http(s), no credentials, default port, a host that resolves to public addresses only. */
async function allowed(u: URL): Promise<boolean> {
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port) return false;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return !privateIp(host);
  if (!host.includes('.') || /(^|\.)(localhost|local|internal|lan|home|arpa)$/i.test(host)) return false;
  try {
    const found = await lookup(host, { all: true });
    return found.length > 0 && found.every((a) => !privateIp(a.address));
  } catch {
    return false;
  }
}

/** The body as bytes, or null once it passes the cap. */
async function bytes(res: Response): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** The page's text: in the charset its headers give, else the one its first bytes declare, else UTF-8. */
function decode(body: Uint8Array, contentType: string): string {
  const head = new TextDecoder('latin1').decode(body.subarray(0, 2048));
  const label = contentType.match(/charset=["']?([\w-]+)/i)?.[1] ?? head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(label).decode(body);
  } catch {
    return new TextDecoder('utf-8').decode(body);
  }
}

/** `POST { "url": "https://…" }` → `{ url, html }` (the address after redirects, the page's HTML), or `{ error }`. */
export async function readPage(request: Request): Promise<Response> {
  if (process.env.READ_LINK !== 'on') return fail(404, 'bad-request');
  if (request.method !== 'POST') return fail(405, 'bad-request');
  // browsers say where a request comes from: only this site's own pages are served
  if (request.headers.get('sec-fetch-site') !== 'same-origin') return fail(403, 'bad-request');

  let target: URL;
  try {
    const body = (await request.json()) as { url?: unknown };
    target = new URL(String(body.url ?? ''));
  } catch {
    return fail(400, 'bad-url');
  }

  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const headers: Record<string, string> = { accept: 'text/html,application/xhtml+xml;q=0.9', 'user-agent': USER_AGENT };
  // the page in the reader's languages, as their browser would ask for it
  const languages = request.headers.get('accept-language');
  if (languages) headers['accept-language'] = languages;

  try {
    let res: Response | null = null;
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      if (!(await allowed(target))) return fail(400, 'bad-url');
      res = await fetch(target, { headers, redirect: 'manual', signal });
      const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (!next) break;
      await res.body?.cancel().catch(() => {});
      target = new URL(next, target);
      res = null;
    }
    if (!res) return fail(502, 'unreachable');
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return fail(502, 'status', { status: res.status });
    }
    const type = res.headers.get('content-type') ?? '';
    if (!/^(text\/html|application\/xhtml\+xml)\b/i.test(type.trim())) {
      await res.body?.cancel().catch(() => {});
      return fail(415, 'not-html');
    }
    const body = await bytes(res);
    if (!body) return fail(413, 'too-large');
    return json(200, { url: target.href, html: decode(body, type) });
  } catch (e) {
    const name = (e as Error)?.name;
    return name === 'TimeoutError' || name === 'AbortError' ? fail(504, 'timeout') : fail(502, 'unreachable');
  }
}
