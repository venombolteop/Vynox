// Only for a fixed HTTPS www.youtube.com/results request, never for redirects.
export function youtubeSearchCookieHeader(file: string, now = Date.now()): string | undefined {
  if (!/^# (?:Netscape HTTP|HTTP) Cookie File\r?(?:\n|$)/.test(file)) return;
  const rows: { path: string; pair: string }[] = [];
  for (const raw of file.split(/\r?\n/)) {
    const line = raw.replace(/^#HttpOnly_/, '');
    if (!line || line.startsWith('#')) continue;
    const fields = line.split('\t');
    if (fields.length !== 7) continue;
    const [domain, subdomains, path, secure, expires, name, value] = fields as
      [string, string, string, string, string, string, string];
    const host = domain.toLowerCase();
    if (host !== 'www.youtube.com' && !(host === '.youtube.com' && subdomains === 'TRUE')) continue;
    if (!['TRUE','FALSE'].includes(secure) || !['TRUE','FALSE'].includes(subdomains)) continue;
    if (path !== '/' && path !== '/results') continue;
    if (!/^\d{1,12}$/.test(expires) || (Number(expires) !== 0 && Number(expires) * 1000 <= now)) continue;
    if (!/^[A-Za-z0-9_!#$%&'*+.^~|-]{1,100}$/.test(name) ||
        !/^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]{0,4096}$/.test(value)) continue;
    if (name.startsWith('__Host-') && (host !== 'www.youtube.com' || subdomains !== 'FALSE' || path !== '/' || secure !== 'TRUE')) continue;
    if (name.startsWith('__Secure-') && secure !== 'TRUE') continue;
    rows.push({ path, pair: name + '=' + value });
    if (rows.length > 100) return;
  }
  const header = rows.sort((a,b) => b.path.length - a.path.length).map(row => row.pair).join('; ');
  return header.length && header.length <= 8192 ? header : undefined;
}
