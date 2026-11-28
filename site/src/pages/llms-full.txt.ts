// /llms-full.txt: the whole documentation in one Markdown file, each page under the file's own title.
import type { APIRoute } from 'astro';
import { docPages } from '../lib/docs';
import { absolute, demoted, pageMarkdown, SUMMARY, VERSION } from '../lib/llms';
import { GITHUB } from '../lib/url';

export const GET: APIRoute = async ({ site }) => {
  const pages = (await docPages()).map((p) => demoted(pageMarkdown(p, site)).trim());
  const text = `# focus-reader

> ${SUMMARY}

Version ${VERSION}, MIT licence. This file is the documentation of ${absolute('', site)} in full; its list of pages is ${absolute('llms.txt', site)}, and the source is ${GITHUB}.

${pages.join('\n\n')}
`;
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
