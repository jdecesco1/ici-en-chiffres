const source = 'https://tipi.bison-fute.gouv.fr/bison-fute-ouvert/publicationsDIR/Evenementiel-DIR/grt/RRN/content.xml';
let cache;
let pending;

async function updateFeed() {
  const upstream = await fetch(source, {signal: AbortSignal.timeout(12000)});
  if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
  const xml = await upstream.text();
  const publication = xml.match(/<(?:[\w.-]+:)?publicationTime>[^<]+<\/(?:[\w.-]+:)?publicationTime>/)?.[0];
  if (!publication) throw new Error('Publication DATEX II manquante');
  const matches = xml.matchAll(/<((?:[\w.-]+:)?situationRecord)\b([^>]*)>[\s\S]*?<\/\1>/g);
  const accidents = [...matches].filter(match => /\btype=["'](?:[\w.-]+:)?Accident["']/.test(match[2]))
    .map(match => match[0]);
  // Bison Futé's DATEX II document declares namespaces on the SOAP envelope and model.
  const declarations = [...new Set(xml.slice(0, xml.indexOf(publication))
    .match(/xmlns(?::[\w.-]+)?="[^"]+"/g) || [])].join(' ');
  return `<accidents ${declarations}>${publication}${accidents.join('')}</accidents>`;
}

export async function liveResponse() {
  try {
    if (!cache || Date.now() - cache.time > 60000) {
      pending ??= updateFeed().then(body => { cache = {body, time: Date.now()}; }).finally(() => { pending = undefined; });
      await pending;
    }
    return new Response(cache.body, {headers: {
      'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store'
    }});
  } catch {
    return new Response('Flux Bison Futé indisponible.', {status: 502, headers: {'Cache-Control': 'no-store'}});
  }
}
