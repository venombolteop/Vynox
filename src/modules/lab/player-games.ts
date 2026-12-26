import { randomBytes, randomInt } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { LabError } from './jobs.js';

const games = ['pattern', 'math'] as const;
type Game = typeof games[number];
type Base = { id: string; game: Game; prompt: string; revealUntil: number; expires: number };
type Challenge = (Base & { game: 'pattern'; sequence: number[] }) | (Base & { game: 'math'; answer: number });
type ScoreRow = { game: Game; best: number; played: number };
type LeaderRow = { alias: string; score: number };
const validGame = (game: unknown): game is Game => game === 'pattern' || game === 'math';

export class PlayerGames {
    private readonly pending = new Map<number, Challenge>();
    private readonly rate = new Map<number, { since: number; count: number }>();

    constructor(private readonly db: DatabaseSync, private readonly now = Date.now) {
        db.exec(`
            CREATE TABLE IF NOT EXISTS game_profiles(
                user INTEGER PRIMARY KEY, alias TEXT NOT NULL COLLATE NOCASE UNIQUE
            ) STRICT;
            CREATE TABLE IF NOT EXISTS game_scores(
                user INTEGER NOT NULL, game TEXT NOT NULL CHECK(game IN ('pattern','math')),
                best INTEGER NOT NULL, played INTEGER NOT NULL,
                PRIMARY KEY(user,game)
            ) STRICT;
            CREATE INDEX IF NOT EXISTS game_scores_rank ON game_scores(game,best DESC,user);
        `);
    }

    /** Bound challenge/limiter memory and mutations even with many signed users. */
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
        return {
            alias: profile ? String(profile.alias) : null,
            enabled: !!profile,
            scores: games.map(game => ({ ...(records.find(x => x.game === game) ?? { game, best: 0, played: 0 }) })),
            leaderboard: { pattern: (rank.all('pattern') as LeaderRow[]).map(row => ({ ...row })),
                math: (rank.all('math') as LeaderRow[]).map(row => ({ ...row })) }
        };
    }

    profile(user: number, data: Record<string, unknown>) {
        this.permit(user);
        if (data.enabled === false) {
            // Remove the public alias, retaining only the user's private game statistics.
            this.db.prepare('DELETE FROM game_profiles WHERE user=?').run(user);
            return this.dashboard(user);
        }
        if (data.enabled !== true || typeof data.alias !== 'string') throw new LabError('Choose a leaderboard alias.');
        const alias = data.alias.trim();
        // ASCII, no whitespace or bidi/confusable tricks. The unique NOCASE column also
        // prevents case-insensitive collisions with another participant's live alias.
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
        } else {
            const a = randomInt(2, 13), b = randomInt(2, 13), c = randomInt(1, 11);
            const multiply = randomInt(0, 2) === 0;
            challenge = { id, game, prompt: multiply ? `${a} × ${b} + ${c}` : `${a} + ${b} × ${c}`,
                answer: multiply ? a * b + c : a + b * c, revealUntil: now, expires: now + 30_000 };
        }
        // One challenge per user; starting another invalidates the previous challenge.
        this.pending.set(user, challenge);
        if (challenge.game === 'pattern') return { ...challenge, sequence: [...challenge.sequence] };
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
        } else {
            if (typeof answer !== 'number' || !Number.isSafeInteger(answer)) throw new LabError('Enter a whole number.');
            correct = answer === challenge.answer;
        }
        this.pending.delete(user); // No replay, including wrong answers.
        const remaining = challenge.expires - now;
        const score = correct ? 100 + Math.min(50, Math.max(0, Math.floor(remaining / 600))) : 0;
        this.db.prepare(`INSERT INTO game_scores(user,game,best,played) VALUES(?,?,?,1)
            ON CONFLICT(user,game) DO UPDATE SET best=max(game_scores.best,excluded.best),played=game_scores.played+1`)
            .run(user, challenge.game, score);
        return { correct, score, ...this.dashboard(user) };
    }
}
