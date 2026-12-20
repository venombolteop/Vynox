import { openGraphTrack, type CatalogAdapter } from './catalog-metadata.js';

export const jioSaavnTrack: CatalogAdapter = async (canonical, get) => {
  if (!/^\/song\/[a-z0-9%_-]+\/[a-z0-9_-]+\/?$/i.test(canonical.pathname))
    throw new Error('Unsupported JioSaavn URL');
  return openGraphTrack(canonical, get);
};
