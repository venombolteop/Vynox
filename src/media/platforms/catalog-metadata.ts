export const record = (x: unknown): Record<string, unknown> => x && typeof x === 'object' ? x as Record<string, unknown> : {};
export const clean = (x: unknown, n = 150) => typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '';
function textFromPage(body: string, key: string): string {
  for (const match of body.matchAll(/<meta\b[^>]{0,2048}>/gi)) {
    const props = new Map([...match[0].matchAll(/([a-z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)]
      .map(a => [a[1]?.toLowerCase(), a[2] ?? a[3] ?? '']));
    if (props.get('property')?.toLowerCase() !== key && props.get('name')?.toLowerCase() !== key) continue;
    return clean(props.get('content')).replace(/&(amp|apos|quot|lt|gt|#39|#x27);/gi, (_m, a: string) =>
      ({ amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', '#39': "'", '#x27': "'" })[a.toLowerCase()] ?? '');
  }
  return '';
}
export async function readLimited(response: Response, limit: number) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('Invalid catalogue response.');
  }
  const reader = response.body.getReader();
  let loaded = 0;
  const chunks: Buffer[] = [];
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      loaded += part.value.byteLength;
      if (loaded > limit) throw new Error('Catalogue response is too large.');
      chunks.push(Buffer.from(part.value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks).toString('utf8');
}

export type Metadata = { title: string; artist?: string };
export type CatalogRequest = (url: URL, accept: string, cap?: number) => Promise<string>;
export type CatalogAdapter = (canonical: URL, get: CatalogRequest, sourceQuery: URLSearchParams) => Promise<Metadata>;

export async function openGraphTrack(url: URL, get: CatalogRequest): Promise<Metadata> {
  const html = await get(url, 'text/html', 1_048_576);
  const artist = textFromPage(html, 'music:musician');
  return { title: textFromPage(html, 'og:title'), artist: /^https?:/i.test(artist) ? undefined : artist };
}
