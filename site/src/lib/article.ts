// A web page's article, as Markdown, for the playground's editor. The site fetches the page (server/read-page.ts,
// a browser cannot); the article is found here with Readability, on a document that is parsed and never shown,
// and written as Markdown with Turndown. Both are loaded only once a link is read.
import type { ReadFailure } from '../../server/read-page.ts';

export interface Article {
  /** the address after redirects */
  url: string;
  title: string;
  /** the page's language, as its primary subtag ("fr"), or '' when it does not say */
  lang: string;
  markdown: string;
}

export type ArticleFailure = ReadFailure | 'no-server' | 'no-article';

export class ArticleError extends Error {
  code: ArticleFailure;
  status?: number;
  constructor(code: ArticleFailure, status?: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

/** What is not prose: left out of the Markdown, as the reader would skip it anyway. */
const NOT_PROSE = new Set(['IMG', 'PICTURE', 'FIGURE', 'TABLE', 'VIDEO', 'AUDIO', 'IFRAME', 'SVG', 'CANVAS', 'FORM', 'BUTTON', 'SCRIPT', 'STYLE', 'NOSCRIPT']);

/** `example.com/a` as typed or pasted: the address it stands for, or null when it is not one. */
export function toAddress(input: string): string | null {
  const s = input.trim();
  if (!s || /\s/.test(s)) return null;
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : null;
  } catch {
    return null;
  }
}

export async function readArticle(endpoint: string, address: string, signal?: AbortSignal): Promise<Article> {
  let res: Response;
  try {
    res = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: address }), signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ArticleError('unreachable');
  }
  let data: { url?: string; html?: string; error?: ReadFailure; status?: number };
  try {
    data = await res.json();
  } catch {
    // no JSON: the site is served without its function (a static host, a preview)
    throw new ArticleError('no-server');
  }
  if (!res.ok || data.error || typeof data.html !== 'string') throw new ArticleError(data.error ?? 'no-server', data.status);

  const [{ Readability }, { default: Turndown }] = await Promise.all([import('@mozilla/readability'), import('turndown')]);
  const url = data.url ?? address;
  // parsed apart from the page: its scripts never run, its images are never fetched
  const doc = new DOMParser().parseFromString(data.html, 'text/html');
  for (const b of doc.querySelectorAll('base')) b.remove();
  const base = doc.createElement('base');
  base.href = url;
  doc.head.prepend(base);
  const lang = (doc.documentElement.lang || doc.querySelector('meta[http-equiv="content-language" i]')?.getAttribute('content') || '').trim();

  const article = new Readability(doc).parse();
  if (!article?.content || !article.textContent?.trim()) throw new ArticleError('no-article');

  const turndown = new Turndown({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '_', hr: '---' });
  // …and a note's marker in the text ("[1]", linked to the note) is not read either
  turndown.remove((node) => NOT_PROSE.has(node.nodeName.toUpperCase()) || (node.nodeName === 'SUP' && !!node.querySelector('a')));
  // a link reads as its words: the address is nothing to read, and a page full of them is hard to edit
  turndown.addRule('link-text', { filter: 'a', replacement: (content) => content });
  const body = turndown
    .turndown(article.content)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!body) throw new ArticleError('no-article');

  const title = (article.title ?? '').replace(/\s+/g, ' ').trim();
  const titled = !title || body.startsWith(`# ${title}`);
  return {
    url,
    title,
    lang: (article.lang || lang).split(/[-_]/)[0].toLowerCase(),
    markdown: titled ? body : `# ${title}\n\n${body}`,
  };
}
