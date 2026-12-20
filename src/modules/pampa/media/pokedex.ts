// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { boundedJson, type JsonFetcher } from '../../../media/json-response.js';
import type { View } from '../ui/cards.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-pokedex');

export const pokedexCommands = ['pokedex'] as const;
export type PokedexCommand = typeof pokedexCommands[number];

const ENDPOINT = 'https://pokeapi.co/api/v2/pokemon/';


type Stat = { base_stat: number; stat: { name: string } };
type Ability = { ability: { name: string } };
type Type = { type: { name: string } };

/** Pure renderer so tests can run without the network. */
export function pokedexView(data: Record<string, unknown>): View {
  const types = (data.types as Type[] | undefined)?.map(entry => entry.type.name).join(', ') ?? '';
  const abilities = (data.abilities as Ability[] | undefined)?.map(entry => entry.ability.name.replaceAll('-', ' ')).join(', ') ?? '';
  const stats = (data.stats as Stat[] | undefined) ?? [];
  const total = stats.reduce((sum, entry) => sum + entry.base_stat, 0);
  const statRow = stats.map(entry => `${entry.stat.name}: ${entry.base_stat}`).join(' · ');
  const name = String(data.name ?? 'unknown');
  return {
    title: name.charAt(0).toUpperCase() + name.slice(1), titleIsData: true, quote: `#${data.id} · PokéAPI`, icon: 'core', iconEmoji: '🔍',
    rows: [
      ['Type', types],
      ['Abilities', abilities],
      ['Height / weight', `${Number(data.height ?? 0) / 10} m · ${Number(data.weight ?? 0) / 10} kg`],
      ['Base stat total', String(total)],
    ],
    lines: [statRow].filter(Boolean),
    linkRows: [['Open in PokéAPI', `${ENDPOINT}${data.id}/`]],
  };
}

export async function pokedexCommand(args: string, fetchImpl: JsonFetcher = fetch): Promise<View> {
  const query = args.trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
  if (!query) {
    return { title: 'Pokédex', quote: 'Look up any Pokémon.', icon: 'core', iconEmoji: '🔍',
      lines: ['Use /pokedex followed by a name or ID, for example /pokedex pikachu.'] };
  }
  try {
    const response = await fetchImpl(ENDPOINT + encodeURIComponent(query), {
      signal: AbortSignal.timeout(8_000), redirect: 'error',
    });
    if (response.status === 404) {
      void response.body?.cancel().catch(error => log.debug('PokéAPI 404 body cancellation failed', error));
      return { title: 'Pokédex', quote: 'Lookup failed', icon: 'core', iconEmoji: '🔍',
        lines: [`Nothing matched “${query}”. Check the name or ID and try again.`] };
    }
    const raw = await boundedJson(response);
    if (!raw || typeof raw !== 'object' || !('id' in raw) || !Number.isSafeInteger(raw.id)) throw new Error('Invalid Pokémon');
    return pokedexView(raw as Record<string, unknown>);
  } catch (error) {
    log.warn('PokéAPI lookup failed', error);
    return { title: 'Pokédex', quote: 'Lookup failed', icon: 'core', iconEmoji: '🔍',
      lines: ['PokéAPI did not answer with usable data. Try again in a moment.'] };
  }
}
