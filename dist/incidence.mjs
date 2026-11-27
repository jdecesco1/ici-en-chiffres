const feed = 'https://www.sentiweb.fr/rss.php?site=fr&lang=fr';

export async function fetchIncidence() {
  const response = await fetch(feed, {signal: AbortSignal.timeout(12000)});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const rss = new DOMParser().parseFromString(await response.text(), 'application/xml');
  const items = [...rss.querySelectorAll('channel > item')];
  const report = items.find(item => /Infection respiratoire aigu[ëe]/i.test(item.querySelector('title')?.textContent));
  const title = report?.querySelector('title')?.textContent ?? '';
  const week = title.match(/^Semaine (\d{4})(0[1-9]|[1-4]\d|5[0-3])\b/i);
  const description = report?.querySelector('description')?.textContent;
  if (!week || !description) throw new Error('Bulletin Sentinelles introuvable');

  const jan4 = Date.UTC(Number(week[1]), 0, 4);
  const mondayOffset = (new Date(jan4).getUTCDay() + 6) % 7;
  const start = jan4 + ((Number(week[2]) - 1) * 7 - mondayOffset) * 86400000;

  const bulletin = items.find(item =>
    item.querySelector('category')?.textContent.trim() === 'Bulletin' &&
    item.querySelector('title')?.textContent.includes(week[1] + week[2]));
  const link = bulletin?.querySelector('link')?.textContent.trim() ?? '';
  const source = /^https:\/\/www\.sentiweb\.fr\/\d+\.pdf$/.test(link) ? link : 'https://www.sentiweb.fr/france/fr/';

  const template = document.createElement('template');
  const rates = {};
  for (const line of description.split(/<br\s*\/?\s*>|<\/p>/i)) {
    template.innerHTML = line;
    const text = template.content.textContent.replace(/\s+/g, ' ').trim();
    const disease = text.match(/^(Grippe|Covid-19)\s*:\s*le taux d['’]incidence\b/i);
    const rate = text.match(/(\d+(?:[,.]\d+)?)\s+cas pour 100\s*000\b/i);
    if (!disease || !rate) continue;
    const interval = text.match(/IC\s*95\s*%\s*\[\s*(\d+(?:[,.]\d+)?)\s*;\s*(\d+(?:[,.]\d+)?)\s*\]/i);
    rates[disease[1].toLowerCase() === 'grippe' ? 'flu' : 'covid'] = {
      value: Number(rate[1].replace(',', '.')),
      interval: interval?.slice(1).map(bound => Number(bound.replace(',', '.')))
    };
  }
  return {start, source, rates};
}
