import { ffmpegBase, localMediaInput, runTool } from './jobs.js';

export const effects = {
  slowed: { name: 'Slowed + reverb', filter: 'aresample=44100,asetrate=35280,aresample=44100,aecho=0.8:0.75:60|120:0.23|0.15,alimiter=limit=0.92' },
  nightcore: { name: 'Nightcore', filter: 'aresample=44100,asetrate=52920,aresample=44100,alimiter=limit=0.92' },
  eightd: { name: '8D', filter: 'aformat=channel_layouts=stereo,apulsator=hz=0.12,alimiter=limit=0.92' },
  bass: { name: 'Bass boost', filter: 'bass=g=8:f=100:w=0.8,alimiter=limit=0.92' },
} as const;
export type Effect = keyof typeof effects;
export const isEffect = (value: string): value is Effect => Object.hasOwn(effects, value);

export async function renderRemix(ffmpeg: string, input: string, output: string, effect: Effect, signal: AbortSignal) {
  await runTool(ffmpeg, [...ffmpegBase, ...localMediaInput, input, '-map', '0:a:0', '-vn', '-sn', '-dn',
    '-af', effects[effect].filter, '-t', '380', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '128k', output], signal);
}
