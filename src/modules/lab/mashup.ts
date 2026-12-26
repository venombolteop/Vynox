import { optionalMatchAdvice } from './ai-advice.js';
import { randomBytes } from 'node:crypto';
import { isAbsolute, join, resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
import type { Message } from '@mtcute/node';
import { readBotCommand } from '../../bot/command-input.js';
import { bounded } from '../../bot/time.js';
import { commandContext } from '../../config/scope.js';
import { logFailure } from '../../log.js';
import { LabError, runTool, ffmpegBase, localMediaInput, type LabJobs, type Task } from './jobs.js';
import { materialize, ownUpload, type Uploaded } from './source.js';
import type { LabDeps } from './install.js';

export type Analysis = { bpm: number; phase: number; tempoConfidence: number; key: number | null; mode: 'major' | 'minor' | null; keyConfidence: number };
export type Match = { tempo: number; pitch: number; offset: number; warnings: string[] };
const confidentTempo = (a: Analysis) => Number.isFinite(a.bpm) && a.bpm >= 55 && a.bpm <= 190 &&
  Number.isFinite(a.phase) && a.phase >= 0 && a.phase <= 1.2 && a.tempoConfidence >= .16;
const confidentKey = (a: Analysis) => Number.isInteger(a.key) && a.key! >= 0 && a.key! < 12 &&
  (a.mode === 'major' || a.mode === 'minor') && a.keyConfidence >= .12;
export function matchTracks(a: Analysis, b: Analysis): Match {
  let tempo = 1, pitch = 0, offset = 0;
  const warnings: string[] = [];
  if (confidentTempo(a) && confidentTempo(b)) {
    const ratios = [b.bpm/a.bpm, b.bpm/(2*a.bpm), 2*b.bpm/a.bpm].sort((x,y) => Math.abs(Math.log(x)) - Math.abs(Math.log(y)));
    const candidate = ratios[0]!;
    if (candidate < .8 || candidate > 1.25) warnings.push('Tempo mismatch is too large; preserving tempo.');
    else {
      tempo = candidate;
      // Positive means the vocals start later; negative trims the vocal lead-in.
      offset = Math.max(-1, Math.min(1, b.phase - a.phase/tempo));
    }
  } else warnings.push('Beat estimate uncertain; no automatic tempo alignment.');
  if (confidentKey(a) && confidentKey(b)) {
    const interval = ((b.key! - a.key! + 18) % 12) - 6;
    if (a.mode !== b.mode || Math.abs(interval) > 4) warnings.push('Key/mode mismatch; preserving original vocal pitch.');
    else pitch = interval;
  } else warnings.push('Key estimate uncertain; no automatic pitch correction.');
  return { tempo, pitch, offset, warnings };
}
export async function mixStems(ffmpeg: string, vocals: string, instrumental: string, output: string, match: Match, signal: AbortSignal) {
  const factor = 2 ** (match.pitch / 12);
  if (!(match.tempo >= .8 && match.tempo <= 1.25 && Math.abs(match.pitch) <= 4 && Math.abs(match.offset) <= 1))
    throw new Error('Invalid stem matching parameters.');
  const delay = match.offset > 0 ? ',adelay=' + Math.round(match.offset * 1000) + ':all=1'
    : match.offset < 0 ? ',atrim=start=' + (-match.offset).toFixed(3) + ',asetpts=PTS-STARTPTS' : '';
  const filters = '[0:a]aresample=44100,asetrate=' + Math.round(44100 * factor) + ',aresample=44100,atempo=' +
    (match.tempo / factor).toFixed(6) + delay + ',volume=0.8[v];[1:a]aresample=44100,volume=0.8[i];' +
    '[v][i]amix=inputs=2:duration=shortest:normalize=0,alimiter=limit=0.92[m]';
  await runTool(ffmpeg, [...ffmpegBase, ...localMediaInput, vocals, ...localMediaInput, instrumental,
    '-filter_complex_threads', '2', '-filter_complex', filters, '-map', '[m]', '-t', '120',
    '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '160k', output], signal);
}
type Settings = { python: string; models?: string; home: string };
async function prepareWav(ffmpeg: string, input: string, output: string, analysis: boolean, signal: AbortSignal) {
  await runTool(ffmpeg, [...ffmpegBase, ...localMediaInput, input, '-map', '0:a:0', '-t', '120',
    '-vn', '-c:a', 'pcm_s16le', '-ar', analysis ? '22050' : '44100', '-ac', analysis ? '1' : '2', output], signal);
}
const analysisScript = resolve(import.meta.dirname, '../../../scripts/mashup-analysis.py');
function pythonEnv(settings: Settings) {
  return { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', HOME: settings.home,
    TORCH_HOME: join(settings.home, 'torch'), OMP_NUM_THREADS: '2', MKL_NUM_THREADS: '2', OPENBLAS_NUM_THREADS: '2',
    PYTHONNOUSERSITE: '1', CUDA_VISIBLE_DEVICES: '' };
}
export async function demucsMashup(ffmpeg: string, first: string, second: string, output: string, settings: Settings, task: Task) {
  const {directory, signal} = task;
  const a = join(directory, 'song-a.wav'), b = join(directory, 'song-b.wav');
  const aa = join(directory, 'analysis-a.wav'), ba = join(directory, 'analysis-b.wav');
  await mkdir(settings.home, { mode: 0o700, recursive: true });
  const env = pythonEnv(settings);
  await prepareWav(ffmpeg, first, a, false, signal);
  await prepareWav(ffmpeg, second, b, false, signal);
  await prepareWav(ffmpeg, first, aa, true, signal);
  await prepareWav(ffmpeg, second, ba, true, signal);
  await task.progress('Estimating tempo and key…');
  const analyze = async (path: string) => JSON.parse(await runTool(settings.python,
    [analysisScript, path], signal, { cwd: directory, env, maxOutput: 4096 })) as Analysis;
  const match = matchTracks(await analyze(aa), await analyze(ba));
  if (match.warnings.length) await task.progress('⚠ ' + match.warnings.join(' '));
  await task.progress('Separating vocals and instrumental on CPU; this may take several minutes…');
  const stems = join(directory, 'stems');
  await runTool(settings.python, ['-m', 'demucs', '-d', 'cpu', '-j', '1', '--shifts', '0',
    '--two-stems', 'vocals', '-n', 'htdemucs', '-o', stems, ...(settings.models ? ['--repo', settings.models] : []), a, b],
    signal, { cwd: directory, env });
  await task.progress('Aligning and mixing stems…');
  await mixStems(ffmpeg, join(stems, 'htdemucs', 'song-a', 'vocals.wav'),
    join(stems, 'htdemucs', 'song-b', 'no_vocals.wav'), output, match, signal);
  return match;
}
export function installMashup(deps: LabDeps, jobs: LabJobs) {
  const {tg,dispatcher,stateDir,ffmpeg,botHandles,shutdown,updating} = deps;
  const python = process.env.VM_DEMUCS_PYTHON?.trim(), models = process.env.VM_DEMUCS_MODEL_DIR?.trim();
  const settings = python && isAbsolute(python) && (!models || isAbsolute(models)) ? { python, models, home: join(stateDir, 'demucs') } : undefined;
  const pending = new Map<string, {source: Uploaded; expires: number}>();
  const say = (m: Message, text: string) => tg.sendText(m.chat.inputPeer, text, { replyTo: m.id, abortSignal: AbortSignal.timeout(8000) });
  const handle = async (m: Message) => {
    if (m.isOutgoing || m.isService || shutdown.signal.aborted) return;
    const input = readBotCommand(m.text, botHandles), actor = m.sender, scope = commandContext(m.chat, actor);
    if (input?.word !== 'mashup' || scope !== 'group' && scope !== 'dm') return;
    if (!jobs.permitCommand(actor.id)) return;
    if (!settings) throw new LabError('AI Mashup is disabled. The host must install CPU Demucs and configure VM_DEMUCS_PYTHON.');
    if (await updating()) throw new LabError('Bot updating. Try later.');
    const args = /^own(?:\s+([a-f0-9]{16}))?$/.exec(input.args);
    if (!args) throw new LabError('Reply to your first authorized audio: /mashup own; then reply to the second with the returned command.');
    for (const [key,value] of pending) if (value.expires <= Date.now()) pending.delete(key);
    const source = await ownUpload(tg, m, actor.id);
    if (!args[1]) {
      if (pending.size >= 128 || [...pending.values()].some(v => v.source.actor === actor.id))
        throw new LabError('A mashup selection is already pending. Use its code within ten minutes.');
      const key = randomBytes(8).toString('hex');
      pending.set(key, {source,expires: Date.now()+600_000});
      await say(m, '🎚 Vocals selected. Reply to your authorized instrumental source with /mashup own ' + key + '\nFirst 120 seconds per song; CPU-only.');
      return;
    }
    const first = pending.get(args[1]);
    if (!first || first.source.actor !== actor.id || first.source.chat !== m.chat.id || first.expires <= Date.now() ||
        first.source.document === source.document)
      throw new LabError('Invalid or expired mashup selection; choose two different uploads in this chat.');
    pending.delete(args[1]);
    const receipt = await say(m, '🎚 Mashup queued…');
    const progress = async (text: string) => { await bounded(tg.editMessage({chatId:m.chat.inputPeer,
      message:receipt.id,text:'🎚 '+text}),8000).catch(()=>{}); };
    await jobs.submit(actor.id, 20 * 60_000, progress, async task => {
      const a = join(task.directory,'a.audio'),b = join(task.directory,'b.audio'),output = join(task.directory,'mashup.mp3');
      await task.progress('Reading both uploads…');
      await materialize(tg,first.source,a,task.signal);await materialize(tg,source,b,task.signal);
      const match = await demucsMashup(ffmpeg,a,b,output,settings,task);
      const advice = await optionalMatchAdvice(match, task.signal);
      const warning = match.warnings.length ? '\n⚠ ' + match.warnings.join(' ') : '';
      await task.progress('Uploading…');
      await tg.sendMedia(m.chat.inputPeer,{type:'audio',file:output,fileName:'mashup.mp3',
        title:first.source.title.slice(0,50)+' × '+source.title.slice(0,50),
        caption:'Tempo ×'+match.tempo.toFixed(2)+' · Pitch '+match.pitch+' semitones'+warning+(advice?'\nOptional AI advice: '+advice:'')},
        {replyTo:receipt.id,abortSignal:task.signal});
      await task.progress('Finished ✓'+warning);
    });
  };
  dispatcher.onNewMessage(m => { void handle(m).catch(async error => {
    if (!(error instanceof LabError)) logFailure('lab','Mashup failed',error,m.chat.id);
    await say(m,error instanceof LabError?error.message:'Mashup processing unavailable; check CPU Demucs installation.').catch(()=>{});
  }); },4);
  return () => pending.clear();
}
