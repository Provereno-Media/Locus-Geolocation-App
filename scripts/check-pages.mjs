import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const [pageUrl, revision] = process.argv.slice(2);
assert(pageUrl && revision, 'Usage: node scripts/check-pages.mjs <page-url> <revision>');
const page = new URL(pageUrl.endsWith('/') ? pageUrl : `${pageUrl}/`);

async function download(path, type) {
  const url = new URL(path, page);
  assert.equal(url.origin, page.origin, 'Expected an asset hosted by Pages');
  url.searchParams.set('revision', revision);
  const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
  assert(response.ok, `${url.pathname} returned HTTP ${response.status}`);
  assert.match(response.headers.get('content-type') ?? '', type, `Wrong MIME type for ${url.pathname}`);
  return response.text();
}

async function verify() {
  const [html, deployedRevision] = await Promise.all([
    download('', /text\/html/i),
    download('deploy-revision.txt', /text\/plain/i),
  ]);
  assert.equal(deployedRevision.trim(), revision, 'Pages is serving a different revision');
  const assets = Array.from(html.matchAll(/\b(?:src|href)="([^"]+\/assets\/[^"]+\.(js|css))"/g));
  for (const [extension, type] of [['js', /javascript/i], ['css', /text\/css/i]]) {
    const entry = assets.find((asset) => asset[2] === extension);
    assert(entry, `HTML is missing the built ${extension} entry`);
    await download(entry[1], type);
  }
}

for (let attempt = 1; ; attempt++) {
  try {
    await verify();
    console.log(`Pages is serving ${revision} with its JavaScript and CSS: ${page.href}`);
    break;
  } catch (error) {
    if (attempt === 8) throw error;
    console.log(`Pages verification attempt ${attempt}: ${error.message}`);
    await delay(5_000);
  }
}
