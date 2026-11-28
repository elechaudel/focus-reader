import { getCollection } from 'astro:content';
import { url } from './url';

/** The documentation's pages, in order. */
export const docPages = async () => (await getCollection('docs')).sort((a, b) => a.data.order - b.data.order);

/**
 * Where a link to the documentation goes: its first page, straight away. /docs/ itself only redirects there, and a
 * link to it would show that empty page for a moment on the way.
 */
export const docsHome = async () => url(`docs/${(await docPages())[0].id}/`);
