// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { View } from '../ui/cards.js';

export const funCommands = [
  'roll', 'toss', 'shrug', 'bluetext', 'rlg', 'decide', 'weebify', 'flirt',
  'truth', 'dare', 'joke', 'pickwinner', 'hyperlink',
] as const;
export type FunCommand = typeof funCommands[number];

const pick = <T>(items: readonly T[], rand: () => number = Math.random): T =>
  items[Math.floor(rand() * items.length)]!;

const shrugFace = '¯\\_(ツ)_/¯';
const emojis = ['😂', '🔥', '💯', '🎉', '😎', '🤣', '👀', '✨', '💀', '🐹', '🍕', '🚀'];

const decider = ['Yes.', 'No.', 'Maybe.', 'Definitely.', 'Absolutely not.', 'Ask again later.',
  'Probably.', 'Not a chance.', 'Signs point to yes.', 'Do it, what could go wrong?'];
const flirts = ['Are you a keyboard? Because you are just my type.',
  'I must be a snowflake, because I fell for you.',
  'Do you have Wi-Fi? Because I feel a connection.',
  'Are you a campfire? You are hot and I want s\u2019more.',
  'Your name must be Google, because you have everything I am searching for.'];
const truths = ['What is the last lie you told?', 'Who was your first crush?',
  'What is the most embarrassing photo on your phone?', 'What is a secret talent nobody knows?',
  'What is the pettiest reason you ever stopped talking to someone?', 'What is the last thing you searched on your phone?'];
const dares = ['Send the fifth photo in your gallery.', 'Type the last message you sent to your crush, word for word.',
  'Change your name to “I am#awesome” for an hour.', 'Say the alphabet backwards in one message.',
  'Post the oldest screenshot you have.', 'Reply to the newest message with only emojis.'];
const jokes = ['Why do programmers prefer dark mode? Because light attracts bugs.',
  'I told my computer I needed a break — it said “no problem, I will go to sleep.”',
  'Why did the scarecrow win an award? He was outstanding in his field.',
  'There are two hard things in computing: cache invalidation, naming things, and off-by-one errors.',
  'A SQL query walks into a bar, goes up to two tables and asks: “may I join you?”'];

const boldOffset = 0x1D5D4; // MATHEMATICAL SANS-SERIF BOLD CAPITAL A
const boldLower = 0x1D5EE;
const boldDigit = 0x1D7EC;

function boldify(text: string) {
  return [...text].map(char => {
    const code = char.codePointAt(0)!;
    if (code >= 65 && code <= 90) return String.fromCodePoint(boldOffset + code - 65);
    if (code >= 97 && code <= 122) return String.fromCodePoint(boldLower + code - 97);
    if (code >= 48 && code <= 57) return String.fromCodePoint(boldDigit + code - 48);
    return char;
  }).join('');
}

export function card(title: string, quote: string, lines: string[], icon: View['icon'] = 'guide'): View {
  return { title, quote, lines: lines.filter(line => line.trim()), icon, iconEmoji: '🎲' };
}

/** Map a fun command to its card. `rand` is injectable for tests. */
export function funCommand(command: FunCommand, args: string, rand: () => number = Math.random): View {
  switch (command) {
    case 'roll': {
      const sides = [6, 20, 100].includes(Number(args.trim())) ? Number(args.trim()) : 6;
      return card('Dice roll', `A ${sides}-sided throw.`, [`🎲 ${Math.floor(rand() * sides) + 1}`], 'core');
    }
    case 'toss':
      return card('Coin toss', 'Heads or tails.', [rand() < 0.5 ? '🪙 Heads' : '🪙 Tails'], 'core');
    case 'shrug':
      return card('Shrug', 'The universal answer.', [shrugFace], 'core');
    case 'bluetext':
      return card('Blue text', 'A classic group prank.', ['Click here to open the blue text.'], 'core');
    case 'rlg': {
      const art = Array.from({ length: 2 }, () =>
        Array.from({ length: 12 }, () => pick(emojis, rand)).join(''));
      return card('Emoji art', 'Fresh from the emoji farm.', art, 'core');
    }
    case 'decide':
      return card('Decision', 'Final answer, no refunds.', [pick(decider, rand)], 'core');
    case 'weebify':
      return args.trim()
        ? { ...card('Weebified', 'Your text, but louder.', [boldify(args.trim().slice(0, 200))], 'core'), linesAreData: true }
        : card('Weebify', 'Your text, but louder.', ['Send /weebify followed by some text.']);
    case 'flirt':
      return card('Flirt mode', 'Use responsibly.', [pick(flirts, rand)], 'core');
    case 'truth':
      return card('Truth', 'No skipping.', [pick(truths, rand)], 'core');
    case 'dare':
      return card('Dare', 'No skipping.', [pick(dares, rand)], 'core');
    case 'joke':
      return card('Joke', 'Guaranteed groan.', [pick(jokes, rand)], 'core');
    case 'pickwinner': {
      const options = args.split(/[,\n]/).map(value => value.trim()).filter(Boolean)
        .flatMap(value => value.split(/\s+/)).filter(Boolean);
      if (options.length < 2) {
        return card('Pick a winner', 'Random, unbiased.', ['Give at least two options: /pickwinner a, b, c']);
      }
      return { ...card('Winner picked', 'Random, unbiased.',
        [`🏆 ${options[Math.floor(rand() * options.length)]!}`, ...options.map(option => `· ${option}`)], 'core'), linesAreData: true };
    }
    case 'hyperlink': {
      const match = /^([\s\S]+?)\s+(https?:\/\/\S+)$/i.exec(args.trim());
      if (!match) {
        return card('Hyperlink', 'Fancy links, one command.', ['Use /hyperlink text https://example.com']);
      }
      const text = match[1]!.trim().slice(0, 200);
      return {
        title: 'Hyperlink', quote: 'Fancy links, one command.', icon: 'guide',
        buttons: [[{ label: `🔗 ${text}`, url: match[2]!, labelIsData: true }]],
      };
    }
  }
}
