import { randomBytes, randomInt } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { LabError } from './jobs.js';

const games = ['pattern', 'math', 'trivia', 'rhythm', 'scramble'] as const;
type Game = typeof games[number];
type Base = { id: string; game: Game; prompt: string; revealUntil: number; expires: number };
type Challenge =
  | (Base & { game: 'pattern'; sequence: number[] })
  | (Base & { game: 'math'; answer: number })
  | (Base & { game: 'trivia'; options: string[]; answer: number })
  | (Base & { game: 'rhythm'; intervalMs: number; taps: number })
  | (Base & { game: 'scramble'; answer: string; scrambled: string; hint: string });
type ScoreRow = { game: Game; best: number; played: number };
type LeaderRow = { alias: string; score: number };
const validGame = (game: unknown): game is Game => games.includes(game as Game);
const triviaBank: Array<[string, string, string[]]> = [
  ['How many semitones are in an octave?', '12', ['8', '10', '12', '16']],
  ['Which instrument has 88 keys?', 'Piano', ['Harp', 'Piano', 'Organ', 'Accordion']],
  ['What does BPM measure?', 'Tempo', ['Volume', 'Tempo', 'Pitch', 'Duration']],
  ['Which note is the tonic of C major?', 'C', ['D', 'G', 'C', 'A']],
  ['How many strings does a standard guitar have?', '6', ['4', '5', '6', '8']],
  ['What is a group of four musicians called?', 'Quartet', ['Trio', 'Quartet', 'Quintet', 'Sextet']],
  ['Which composer wrote the Ninth Symphony?', 'Beethoven', ['Mozart', 'Bach', 'Beethoven', 'Chopin']],
  ['What is the rapid alternation of two notes called?', 'Tremolo', ['Trill', 'Tremolo', 'Glissando', 'Staccato']],
  ['Which clef is used for bass instruments?', 'Bass clef', ['Treble clef', 'Alto clef', 'Bass clef', 'Percussion clef']],
  ['What does "forte" mean in music?', 'Loud', ['Soft', 'Loud', 'Fast', 'Slow']],
  ['What does "piano" mean as a dynamic marking?', 'Soft', ['Soft', 'Loud', 'Bright', 'Sharp']],
  ['How many lines are on a standard musical staff?', '5', ['4', '5', '6', '7']],
  ['Which instrument is played with a bow?', 'Violin', ['Flute', 'Violin', 'Trumpet', 'Drum']],
  ['What is the main melody of a song often called?', 'Lead vocal', ['Bassline', 'Lead vocal', 'Chord progression', 'Percussion']],
  ['Which genre originated in New Orleans?', 'Jazz', ['Jazz', 'Opera', 'Folk', 'Reggae']],
  ['What is a repeated section of a song called?', 'Chorus', ['Bridge', 'Chorus', 'Outro', 'Intro']],
  ['Which device mixes and shapes audio signals?', 'Mixer', ['Mixer', 'Metronome', 'Tuner', 'Microphone']],
  ['What is the interval between two notes sounding together?', 'Harmony', ['Rhythm', 'Harmony', 'Tempo', 'Dynamics']],
  ['How many beats are in common 4/4 time per bar?', '4', ['3', '4', '6', '8']],
  ['Which software term means recording audio in layers?', 'Multitracking', ['Multitracking', 'Normalizing', 'Quantizing', 'Looping']],
];
const scrambleBank = ['MELODY', 'RHYTHM', 'CHORD', 'TEMPO', 'BASS', 'SONATA', 'OPERA', 'VOCAL', 'DRUMS', 'GUITAR', 'PIANO', 'ALBUM', 'REMIX', 'CHORUS', 'VERSE', 'TREBLE', 'CLEF', 'SCALE', 'STUDIO', 'MIXER', 'BEATS', 'SYNTH', 'FLUTE', 'VIOLIN'];
const shuffle = <T,>(list: readonly T[]) => [...list].sort(() => randomInt(0, 3) - 1);
const checkConstraint = "CHECK(game IN ('pattern','math','trivia','rhythm','scramble'))";

export class PlayerGames {
    private readonly pending = new Map<number, Challenge>();
    private readonly rate = new Map<number, { since: number; count: number }>();

    constructor(private readonly db: DatabaseSync, private readonly now = Date.now) {
        db.exec(`
            CREATE TABLE IF NOT EXISTS game_profiles(
                user INTEGER PRIMARY KEY, alias TEXT NOT NULL COLLATE NOCASE UNIQUE
            ) STRICT;
            CREATE TABLE IF NOT EXISTS game_scores(
                user INTEGER NOT NULL, game TEXT NOT NULL ${checkConstraint},
                best INTEGER NOT NULL, played INTEGER NOT NULL,
                PRIMARY KEY(user,game)
            ) STRICT;
        `);
        const table = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='game_scores'").get() as { sql?: string } | undefined;
        if (table?.sql && !table.sql.includes("'trivia'")) {
            db.exec(`
                DROP INDEX IF EXISTS game_scores_rank;
                CREATE TABLE game_scores_v2(
                    user INTEGER NOT NULL, game TEXT NOT NULL ${checkConstraint},
                    best INTEGER NOT NULL, played INTEGER NOT NULL,
                    PRIMARY KEY(user,game)
                ) STRICT;
                INSERT INTO game_scores_v2 SELECT * FROM game_scores;
                DROP TABLE game_scores;
                ALTER TABLE game_scores_v2 RENAME TO game_scores;
                CREATE INDEX game_scores_rank ON game_scores(game,best DESC,user);
            `);
        }
        db.exec('CREATE INDEX IF NOT EXISTS game_scores_rank ON game_scores(game,best DESC,user);');
    }

    private permit(user: number) {
        const now = this.now();
        if (!Number.isSafeInteger(user) || user < 1) throw new LabError('Invalid player.');
        for (const [id, entry] of this.pending) if (entry.expires <= now) this.pending.delete(id);
        for (const [id, entry] of this.rate) if (now - entry.since >= 60_000) this.rate.delete(id);
        let entry = this.rate.get(user);
        if (!entry) {
            if (this.rate.size >= 4096) throw new LabError('Game service busy; try again shortly.');
            entry = { since: now, count: 0 };
            this.rate.set(user, entry);
        }
        if (++entry.count > 24) throw new LabError('Slow down; try again in a minute.');
    }

    dashboard(user: number) {
        const profile = this.db.prepare('SELECT alias FROM game_profiles WHERE user=?').get(user);
        const records = this.db.prepare('SELECT game,best,played FROM game_scores WHERE user=?').all(user) as ScoreRow[];
        const rank = this.db.prepare(`SELECT p.alias,s.best AS score FROM game_scores s
            JOIN game_profiles p ON p.user=s.user WHERE s.game=? AND s.best>0
            ORDER BY s.best DESC,p.alias COLLATE NOCASE LIMIT 20`);
        const leaderboard = Object.fromEntries(games.map(game => [game, (rank.all(game) as LeaderRow[]).map(row => ({ ...row }))]));
        return {
            alias: profile ? String(profile.alias) : null,
            enabled: !!profile,
            scores: games.map(game => ({ ...(records.find(x => x.game === game) ?? { game, best: 0, played: 0 }) })),
            leaderboard
        };
    }

    profile(user: number, data: Record<string, unknown>) {
        this.permit(user);
        if (data.enabled === false) {
            this.db.prepare('DELETE FROM game_profiles WHERE user=?').run(user);
            return this.dashboard(user);
        }
        if (data.enabled !== true || typeof data.alias !== 'string') throw new LabError('Choose a leaderboard alias.');
        const alias = data.alias.trim();
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{2,19}$/.test(alias)) {
            throw new LabError('Alias must be 3–20 letters, numbers, underscores or hyphens.');
        }
        if (/^(?:admin|moderator|staff|official|vynox|system)(?:$|[-_0-9])/i.test(alias)) {
            throw new LabError('Choose an alias that does not suggest an official account.');
        }
        const existing = this.db.prepare('SELECT 1 FROM game_profiles WHERE alias=? COLLATE NOCASE AND user<>?').get(alias, user);
        if (existing) throw new LabError('Alias already taken. Choose another.');
        this.db.prepare('INSERT INTO game_profiles VALUES(?,?) ON CONFLICT(user) DO UPDATE SET alias=excluded.alias').run(user, alias);
        return this.dashboard(user);
    }

    start(user: number, game: unknown) {
        this.permit(user);
        if (!validGame(game)) throw new LabError('Unknown game.');
        if (!this.pending.has(user) && this.pending.size >= 2048) throw new LabError('Game service busy; try again shortly.');
        const now = this.now(), id = randomBytes(16).toString('hex');
        let challenge: Challenge;
        if (game === 'pattern') {
            challenge = { id, game, prompt: 'Memorize the five tiles in order.', sequence: Array.from({ length: 5 }, () => randomInt(1, 5)),
                revealUntil: now + 4000, expires: now + 34_000 };
        } else if (game === 'math') {
            const a = randomInt(2, 13), b = randomInt(2, 13), c = randomInt(1, 11);
            const multiply = randomInt(0, 2) === 0;
            challenge = { id, game, prompt: multiply ? `${a} × ${b} + ${c}` : `${a} + ${b} × ${c}`,
                answer: multiply ? a * b + c : a + b * c, revealUntil: now, expires: now + 30_000 };
        } else if (game === 'trivia') {
            const [question, answer, options] = triviaBank[randomInt(0, triviaBank.length)]!;
            const order = shuffle(options.map((text, index) => ({ text, correct: text === answer })));
            challenge = { id, game, prompt: question, options: order.map(x => x.text), answer: order.findIndex(x => x.correct),
                revealUntil: now, expires: now + 30_000 };
        } else if (game === 'rhythm') {
            const intervalMs = [450, 550, 650, 750][randomInt(0, 4)]!;
            challenge = { id, game, prompt: `Tap the beat ${intervalMs} ms apart, 4 taps total.`, intervalMs, taps: 4,
                revealUntil: now, expires: now + 30_000 };
        } else {
            const answer = scrambleBank[randomInt(0, scrambleBank.length)]!;
            let scrambled = shuffle(answer.split('')).join('');
            if (scrambled === answer) scrambled = scrambled.slice(1) + scrambled[0];
            challenge = { id, game, prompt: 'Unscramble the music word.', answer, scrambled, hint: `${answer.length} letters`,
                revealUntil: now, expires: now + 30_000 };
        }
        this.pending.set(user, challenge);
        if (challenge.game === 'pattern') return { ...challenge, sequence: [...challenge.sequence] };
        if (challenge.game === 'trivia') return { id: challenge.id, game: challenge.game, prompt: challenge.prompt, options: [...challenge.options], revealUntil: challenge.revealUntil, expires: challenge.expires };
        if (challenge.game === 'scramble') return { id: challenge.id, game: challenge.game, prompt: challenge.prompt, scrambled: challenge.scrambled, hint: challenge.hint, revealUntil: challenge.revealUntil, expires: challenge.expires };
        if (challenge.game === 'rhythm') return { id: challenge.id, game: challenge.game, prompt: challenge.prompt, intervalMs: challenge.intervalMs, taps: challenge.taps, revealUntil: challenge.revealUntil, expires: challenge.expires };
        const { answer: _answer, ...publicChallenge } = challenge;
        return publicChallenge;
    }

    finish(user: number, id: unknown, answer: unknown) {
        this.permit(user);
        const challenge = this.pending.get(user), now = this.now();
        if (typeof id !== 'string' || !challenge || challenge.id !== id || challenge.expires <= now) {
            throw new LabError('Round has expired or already been finished. Start another.');
        }
        if (now < challenge.revealUntil) throw new LabError('Wait until the sequence disappears.');
        let correct: boolean;
        if (challenge.game === 'pattern') {
            if (!Array.isArray(answer) || answer.length !== 5 || !answer.every(n => Number.isInteger(n) && n >= 1 && n <= 4)) {
                throw new LabError('Choose five tiles to finish the round.');
            }
            correct = challenge.sequence.every((n, i) => n === answer[i]);
        } else if (challenge.game === 'math') {
            if (typeof answer !== 'number' || !Number.isSafeInteger(answer)) throw new LabError('Enter a whole number.');
            correct = answer === challenge.answer;
        } else if (challenge.game === 'trivia') {
            if (typeof answer !== 'number' || !Number.isSafeInteger(answer) || answer < 0 || answer >= challenge.options.length) {
                throw new LabError('Choose one of the options.');
            }
            correct = answer === challenge.answer;
        } else if (challenge.game === 'rhythm') {
            if (!Array.isArray(answer) || answer.length !== challenge.taps || !answer.every(n => Number.isFinite(n) && n >= 0 && n <= 10_000)) {
                throw new LabError('Tap the beat the required number of times.');
            }
            const offsets = [...answer].sort((a, b) => Number(a) - Number(b));
            correct = offsets.slice(1).every((value, i) => Math.abs(Number(value) - Number(offsets[i]) - challenge.intervalMs) <= 180);
        } else {
            if (typeof answer !== 'string' || answer.trim().length < 2 || answer.trim().length > 24) throw new LabError('Enter the unscrambled word.');
            correct = answer.trim().toUpperCase() === challenge.answer;
        }
        this.pending.delete(user);
        const remaining = challenge.expires - now;
        const score = correct ? 100 + Math.min(50, Math.max(0, Math.floor(remaining / 600))) : 0;
        this.db.prepare(`INSERT INTO game_scores(user,game,best,played) VALUES(?,?,?,1)
            ON CONFLICT(user,game) DO UPDATE SET best=max(game_scores.best,excluded.best),played=game_scores.played+1`)
            .run(user, challenge.game, score);
        return { correct, score, ...this.dashboard(user) };
    }
}
