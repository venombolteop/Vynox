// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { boundedJson, type JsonFetcher } from '../../../media/json-response.js';
import type { View } from '../ui/cards.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-anime');

export const animeCommands = ['anime', 'manga', 'character'] as const;
export type AnimeCommand = typeof animeCommands[number];

const ENDPOINT = 'https://graphql.anilist.co';

const mediaQuery = `
query ($search: String, $type: MediaType) {
  Media(search: $search, type: $type) {
    title { romaji english native }
    format status episodes duration chapters volumes
    averageScore genres siteUrl
    description(asHtml: false)
  }
}`;
const characterQuery = `
query ($search: String) {
  Character(search: $search) {
    name { full native }
    favourites
    description(asHtml: false)
    media(perPage: 2) { nodes { title { romaji } } }
  }
}`;



function clean(text: unknown, max: number) {
  return (typeof text === 'string' ? text.slice(0, 8_192) : '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, '\'')
    .split('\n').map(line => line.trim()).filter(Boolean)
    .join(' ')
    .slice(0, max);
}

const lines = (text: string) => {
  const words = text.split(' ');
  const chunks: string[] = [];
  let current = '';
  for (const word of words) {
    if ((current + ' ' + word).trim().length > 90) { chunks.push(current.trim()); current = word; }
    else current = (current + ' ' + word).trim();
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.slice(0, 4);
};

/** Pure renderers so tests can run without the network. */
export function mediaView(kind: 'Anime' | 'Manga', data: Record<string, unknown>): View {
  const title = (data.title as Record<string, string | null> | undefined);
  const name = title?.english || title?.romaji || title?.native || 'Unknown';
  const genres = Array.isArray(data.genres) ? data.genres.join(', ') : '';
  const rows: [string, string][] = [];
  if (data.format) rows.push(['Format', String(data.format).replaceAll('_', ' ')]);
  if (data.status) rows.push(['Status', String(data.status).replaceAll('_', ' ')]);
  if (data.averageScore != null) rows.push(['Score', `${data.averageScore}/100`]);
  if (kind === 'Anime' && data.episodes != null) rows.push(['Episodes', String(data.episodes)]);
  if (kind === 'Anime' && data.duration != null) rows.push(['Duration', `${data.duration} min`]);
  if (kind === 'Manga' && data.chapters != null) rows.push(['Chapters', String(data.chapters)]);
  if (kind === 'Manga' && data.volumes != null) rows.push(['Volumes', String(data.volumes)]);
  if (genres) rows.push(['Genres', genres]);
  return {
    title: name, titleIsData: true, quote: kind + ' · AniList', icon: 'guide', iconEmoji: '🔍',
    rows, linesAreData: true, lines: lines(clean(data.description as string | undefined, 400)),
    linkRows: data.siteUrl ? [['Open on AniList', String(data.siteUrl)]] : undefined,
  };
}

export function characterView(data: Record<string, unknown>): View {
  const name = (data.name as Record<string, string | null> | undefined);
  const media = data.media as { nodes?: Array<{ title?: { romaji?: string } }> } | undefined;
  const shows = (media?.nodes ?? []).map(node => node.title?.romaji).filter(Boolean).join(', ');
  return {
    title: name?.full || 'Unknown', titleIsData: true, quote: 'Character · AniList', icon: 'guide', iconEmoji: '🔍',
    rows: [
      ...(name?.native ? [['Native', name.native] as [string, string]] : []),
      ...(data.favourites != null ? [['Favourites', String(data.favourites)] as [string, string]] : []),
      ...(shows ? [['Known from', shows] as [string, string]] : []),
    ],
    linesAreData: true, lines: lines(clean(data.description as string | undefined, 400)),
  };
}

export async function animeCommand(command: AnimeCommand, args: string,
  fetchImpl: JsonFetcher = fetch): Promise<View> {
  const search = args.trim().slice(0, 100);
  if (!search) {
    return { title: 'AniList search', quote: 'Anime, manga and characters.', icon: 'guide', iconEmoji: '🔍',
      lines: [`Use /${command} followed by a name, for example /${command} steins;gate.`] };
  }
  const kind = command === 'anime' ? 'Anime' : command === 'manga' ? 'Manga' : null;
  const query = kind ? mediaQuery : characterQuery;
  const variables = kind ? { search, type: kind } : { search };
  let payload: { data?: Record<string, unknown>; errors?: unknown };
  try {
    const response = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(8_000), redirect: 'error',
    });
    if (response.status === 404) {
      void response.body?.cancel().catch(error => log.debug('AniList 404 body cancellation failed', error));
      payload = {};
    }
    else {
      const raw = await boundedJson(response);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('AniList response malformed');
      payload = raw as typeof payload;
    }
  } catch (error) {
    log.warn('AniList request failed', error);
    return { title: 'AniList unreachable', quote: 'Search failed', icon: 'guide', iconEmoji: '🔍',
      lines: ['AniList did not answer. Try again in a moment.'] };
  }
  const data = payload.data?.[kind ? 'Media' : 'Character'] as Record<string, unknown> | undefined;
  if (!data) {
    return { title: 'Not found', quote: 'AniList search', icon: 'guide', iconEmoji: '🔍',
      lines: [`Nothing matched “${search}”. Check the spelling and try again.`] };
  }
  try { return kind ? mediaView(kind, data) : characterView(data); }
  catch (error) {
    log.warn('AniList response could not be rendered', error);
    return { title: 'AniList unavailable', quote: 'Unexpected provider response', lines: ['Try again in a moment.'] };
  }
}
