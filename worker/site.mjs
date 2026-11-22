const types = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  webmanifest: 'application/manifest+json',
  json: 'application/json',
  png: 'image/png'
};

export default {
  async fetch(request) {
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, {status: 405});
    const {pathname} = new URL(request.url);
    if (pathname === '/api/road-accidents') return liveResponse();
    const path = pathname === '/' ? '/index.html' : pathname;
    if (!Object.hasOwn(assets, path)) return new Response('Page introuvable', {status: 404});
    const bytes = Uint8Array.from(atob(assets[path]), char => char.charCodeAt(0));
    const body = request.method === 'HEAD' ? null : new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(body, {headers: {
      'Content-Type': types[path.split('.').pop()] || 'application/octet-stream',
      'Cache-Control': 'private, max-age=0, must-revalidate'
    }});
  }
};
