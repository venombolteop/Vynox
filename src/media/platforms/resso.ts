import { openGraphTrack, type CatalogAdapter } from './catalog-metadata.js';

export const ressoTrack: CatalogAdapter = async (canonical, get) => {
  if (!/^\/(track|song)\/[a-z0-9%_/-]+\/?$/i.test(canonical.pathname))
    throw new Error('Unsupported Resso URL');
  return openGraphTrack(canonical, get);
};
