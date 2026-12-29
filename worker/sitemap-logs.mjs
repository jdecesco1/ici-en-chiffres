function crawlerType(userAgent) {
  if (/\bGoogle-InspectionTool\b/i.test(userAgent)) return 'Google-InspectionTool';
  if (/\bGooglebot\b/i.test(userAgent)) return 'Googlebot';
  if (/google/i.test(userAgent)) return 'Other Google user agent';
  return 'Other';
}

export default {
  async fetch(request, env) {
    const response = await env.ASSETS.fetch(request);
    const path = new URL(request.url).pathname;
    if (path === '/sitemap.xml' || path === '/sitemap.txt') {
      console.log({
        event: 'sitemap_response',
        path,
        method: request.method,
        crawler: crawlerType(request.headers.get('User-Agent') ?? ''),
        networkAsn: request.cf?.asn,
        status: response.status,
        contentType: response.headers.get('Content-Type')
      });
    }
    return response;
  }
};
