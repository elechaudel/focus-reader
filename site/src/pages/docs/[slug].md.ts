// Each page of the documentation as Markdown, at /docs/<page>.md (see lib/llms.ts).
import type { APIRoute, GetStaticPaths } from 'astro';
import { docPages } from '../../lib/docs';
import { pageMarkdown } from '../../lib/llms';

export const getStaticPaths: GetStaticPaths = async () => (await docPages()).map((page) => ({ params: { slug: page.id }, props: { page } }));

export const GET: APIRoute = ({ props, site }) =>
  new Response(pageMarkdown(props.page, site), { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
