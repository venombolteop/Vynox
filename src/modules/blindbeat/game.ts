import { randomBytes, randomInt } from 'node:crypto';
import type { PreviewOutcome, Rooms, Track } from '../../playback/rooms.js';
import type { EmojiPalette } from '../../ui/emoji.js';
import { buttonRow, escape, quote, table, title } from '../../ui/layout.js';
import { linkedTrack } from '../../ui/track-link.js';

export const blindbeatCallback = 'vmbb:';
export const blindbeatPlay = (data: string) => /^vmbb:[a-f0-9]{16}:play$/.test(data);
const clipSeconds = 7;
const answerMs = 30_000;
const replayMs = 10 * 60_000;
const pendingLimit = 4;
const roundLimit = 64;
const playerLimit = 128;
const names = ['A', 'B', 'C', 'D'] as const;
const pickable = /^[a-zA-Z0-9_-]{11}$/;

type Cards = { send(markup: string): Promise<number>; edit(id: number, markup: string): Promise<unknown> };
type Selection = { choices: Track[]; answer: number; offset: number };
type Phase = 'preparing' | 'guessing' | 'revealed';
type Round = { token: string; phase: Phase; message?: number; until: number; played: boolean; voters: Set<number>;
  abort: AbortController; timer?: ReturnType<typeof setTimeout>; selection: Selection; cards: Cards };
const clean = (value: string, length: number) =>
  Array.from(value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, length).join('');

export function blindbeatSelection(tracks: readonly Track[], random = randomInt): Selection | undefined {
  const candidates: Track[] = [];
  const ids = new Set<string>();
  const titles = new Set<string>();
  for (const track of tracks.slice(0, 30)) {
    if (track.source !== 'api' || track.video || !pickable.test(track.id) || ids.has(track.id) ||
        !Number.isInteger(track.seconds) || track.seconds! < 16 || track.seconds! > 720) continue;
    const name = clean(track.title, 100);
    const key = name.toLocaleLowerCase('en').normalize('NFKC').replace(/[\p{P}\p{S}\s]+/gu, '');
    if (!key || name === track.id || titles.has(key)) continue;
    ids.add(track.id);
    titles.add(key);
    candidates.push({ source: 'api', id: track.id, title: name,
      seconds: track.seconds, artist: track.artist ? clean(track.artist, 80) : undefined });
  }
  if (candidates.length < 4) return;
  const choices: Track[] = [];
  for (let i = 0; i < 4; i++) choices.push(candidates.splice(random(candidates.length), 1)[0]!);
  const answer = random(choices.length);
  const offset = Math.min(30, Math.max(5, Math.floor(choices[answer]!.seconds! / 4)));
  return { choices, answer, offset };
}

function preparing(ids: EmojiPalette) {
  return title('Blindbeat preparing', ids, 'MUSIC') +
    quote('Join Voice Chat for the 7-second clip. The choices appear after playback.', ids, 'CLOCK');
}
function question(round: Round, ids: EmojiPalette) {
  return title('Blindbeat', ids, 'MUSIC') + quote(`The ${clipSeconds}-second clip ended. Pick the song you heard.`, ids, 'CLOCK') +
    table(round.selection.choices.map((track, i) => [names[i]!, escape(track.title), 'MUSIC']),
      ids, ['Choice', 'Track']) +
    buttonRow(names.map((text, i) => ({ text, icon: 'VOTES', data: blindbeatCallback + round.token + ':' + i })), ids) +
    quote('Choose one answer. Each member gets one guess.', ids, 'INFO');
}
function result(round: Round, ids: EmojiPalette) {
  const track = round.selection.choices[round.selection.answer]!;
  return title('Blindbeat revealed', ids, 'OK') + quote('Voice Chat · Mystery track', ids, 'MUSIC') +
    table([['Answer', linkedTrack(track), 'MUSIC'], ['Guesses', String(round.voters.size), 'VOTES']], ids) +
    buttonRow([{ text: 'Play Full Track', icon: 'PLAY', style: 'success', data: blindbeatCallback + round.token + ':play' }], ids);
}
const failures: Readonly<Record<Exclude<PreviewOutcome, 'completed'>, string>> = {
  busy: 'Playback is in use. Wait for the current queue to finish.',
  cancelled: 'The round was cancelled before the clip finished.',
  'no-call': 'Open Voice Chat and make sure the assistant is in this group.',
  media: 'Could not prepare a complete clip. Try another genre or song search.',
  join: 'Could not verify the assistant in Voice Chat. Check the call and the assistant account.',
  muted: 'The assistant is muted in Voice Chat. Unmute it and try again.',
  'stream-ended-early': 'The clip ended too early. No answers were shown. Try another track.',
  'stream-failed': 'The assistant lost the stream. Check Voice Chat and try again.',
  'stream-timeout': 'The clip was not confirmed. Check Voice Chat and try again.',
};
function unavailable(ids: EmojiPalette, reason: Exclude<PreviewOutcome, 'completed'>) {
  return title('Blindbeat unavailable', ids, 'WARN') + quote(failures[reason], ids, 'INFO');
}

export class Blindbeat {
  private readonly rounds = new Map<number, Round>();
  private closing = false;

  constructor(private readonly rooms: Pick<Rooms, 'view' | 'preview' | 'previewing'>,
    private readonly ids: EmojiPalette, private readonly now = Date.now, private readonly random = randomInt) {}

  private remove(chat: number, round: Round) {
    if (this.rounds.get(chat) !== round) return;
    this.rounds.delete(chat);
    if (round.timer) clearTimeout(round.timer);
    round.abort.abort();
  }

  async start(chat: number, tracks: readonly Track[], cards: Cards): Promise<string | undefined> {
    if (this.closing || !Number.isSafeInteger(chat) || chat >= 0) return 'Open Blindbeat in a group.';
    const now = this.now();
    for (const [id, item] of this.rounds) if (item.until <= now) this.remove(id, item);
    const current = this.rounds.get(chat);
    if (current && current.phase !== 'revealed') return 'This group already has a Blindbeat round.';
    if ([...this.rounds.values()].filter(r => r.phase !== 'revealed').length >= pendingLimit)
      return 'Too many Blindbeat rounds are active. Try again shortly.';
    const view = this.rooms.view(chat);
    if (this.rooms.previewing(chat) || view.current || view.interrupted || view.pending.length)
      return 'Finish the current queue before starting Blindbeat.';
    const selection = blindbeatSelection(tracks, this.random);
    if (!selection) return 'I could not verify four playable tracks for this theme. Try an artist name, for example /blindbeat Arijit Singh.';
    if (current) this.remove(chat, current);
    if (this.rounds.size >= roundLimit) {
      const expired = [...this.rounds].find(([, item]) => item.phase === 'revealed');
      if (!expired) return 'Blindbeat is busy. Try again shortly.';
      this.remove(...expired);
    }
    const round: Round = { token: randomBytes(8).toString('hex'), phase: 'preparing',
      until: now + 120_000, played: false, voters: new Set(), abort: new AbortController(), selection, cards };
    this.rounds.set(chat, round);
    try {
      round.message = await cards.send(preparing(this.ids));
    } catch {
      this.remove(chat, round);
      return; // An ambiguous card delivery must not duplicate the card or play an unseen question.
    }
    if (!Number.isSafeInteger(round.message) || round.message <= 0 || this.rounds.get(chat) !== round ||
        this.closing || round.until <= this.now()) {
      this.remove(chat, round);
      return;
    }
    const outcome = await this.rooms.preview(chat, selection.choices[selection.answer]!, selection.offset, round.abort.signal)
      .catch(() => 'join' as const);
    if (this.rounds.get(chat) !== round || this.closing) return;
    if (outcome !== 'completed') {
      this.remove(chat, round);
      console.warn('Blindbeat clip not confirmed:', outcome);
      await cards.edit(round.message, unavailable(this.ids, outcome)).catch(() => {});
      return;
    }
    try { await cards.edit(round.message, question(round, this.ids)); }
    catch {
      this.remove(chat, round);
      console.warn('Blindbeat question edit not confirmed.');
      return;
    }
    if (this.rounds.get(chat) !== round || this.closing) return;
    round.phase = 'guessing';
    round.until = this.now() + answerMs;
    round.timer = setTimeout(() => { void this.reveal(chat, round); }, answerMs);
    round.timer.unref?.();
  }

  private async reveal(chat: number, round: Round) {
    if (this.closing || this.rounds.get(chat) !== round || round.phase !== 'guessing' || !round.message) return;
    if (round.timer) clearTimeout(round.timer);
    round.phase = 'revealed';
    round.until = this.now() + replayMs;
    await round.cards.edit(round.message, result(round, this.ids)).catch(() => {});
  }

  async answer(chat: number, user: number, message: number, data: string): Promise<{ notice: string; play?: Track }> {
    const match = /^vmbb:([a-f0-9]{16}):([0-3]|play)$/.exec(data);
    const round = this.rounds.get(chat);
    if (this.closing || !match || !round || !Number.isSafeInteger(user) || user <= 0 ||
        round.token !== match[1] || round.message !== message) return { notice: 'That Blindbeat card has expired.' };
    if (this.now() >= round.until) {
      if (round.phase === 'guessing') void this.reveal(chat, round);
      return { notice: 'The answer window is closed.' };
    }
    if (match[2] === 'play') {
      if (round.phase !== 'revealed' || round.played) return { notice: 'This full track is not available to queue from that button.' };
      if (this.rooms.previewing(chat)) return { notice: 'Wait for the mystery clip to finish.' };
      round.played = true;
      return { notice: 'Adding the full track…', play: { ...round.selection.choices[round.selection.answer]! } };
    }
    if (round.phase === 'preparing') return { notice: 'Wait until the clip finishes in Voice Chat.' };
    if (round.phase === 'revealed') return { notice: 'This round has already been revealed.' };
    if (round.voters.has(user)) return { notice: 'You already guessed this round.' };
    if (round.voters.size >= playerLimit) return { notice: 'This round is full.' };
    round.voters.add(user);
    if (Number(match[2]) !== round.selection.answer) return { notice: 'Not quite! Wait for the reveal.' };
    void this.reveal(chat, round);
    return { notice: 'Correct! You guessed the mystery track.' };
  }

  occupied() {
    const now = this.now();
    return [...this.rounds.values()].some(round => round.phase !== 'revealed' && round.until > now);
  }

  leave(chat: number) { const round = this.rounds.get(chat); if (round) this.remove(chat, round); }
  close() { this.closing = true; for (const [chat, round] of this.rounds) this.remove(chat, round); }
}
