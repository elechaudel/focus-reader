// The playground's "read a link", on Netlify: fetches a web page for the page that asks (site/server/read-page.ts).
import { readPage } from '../../site/server/read-page.ts';

export default (request: Request) => readPage(request);

export const config = {
  // with the slash the site's addresses end with (astro.config.mjs, trailingSlash), and without
  path: ['/api/read/', '/api/read'],
  // a reader pastes a link now and then: anything faster than this is not one
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
