import { safeError } from '../log.js';
import { NTgCalls, ConnectionKind, ConnectionState, LogLevel, MediaSource, StreamDevice, StreamMode, StreamType, setLogLevel, type MediaDescription } from 'ntgcalls';
import { nativeLogLevel } from './log-config.js';
import { operations } from './engine.js';
import { CameraPipe } from './camera-pipe.js';
import { FramePump, isPlaybackFile } from './frame-pump.js';

setLogLevel(LogLevel[nativeLogLevel()]);
let nativeEngine: NTgCalls | undefined;
let chat: bigint | undefined;
let player: FramePump | undefined;
let hasCamera = false;
let cameraPipe: CameraPipe | undefined;
const microphone = { mediaSource: MediaSource.EXTERNAL, input: '', keepOpen: false, sampleRate: 48_000, channelCount: 2 };
async function closeCamera(engine: NTgCalls, key: bigint) {
  const pipe = cameraPipe;
  pipe?.stopProducer();
  try {
    if (hasCamera) await engine.setStreamSources(key, StreamMode.CAPTURE, { microphone });
  } finally {
    hasCamera = false;
    cameraPipe = undefined;
    await pipe?.close();
  }
}
let work: Promise<void> = Promise.resolve();
const emit = (event: object) => { if (process.connected) process.send?.(event, () => {}); };
function openEngine() {
  if (nativeEngine) return nativeEngine;
  const engine = new NTgCalls();
  engine.onConnectionChange((id, state) => { if (id === chat) emit({ kind: 'connection', state }); });
  engine.onStreamEnd((id, type, device) => { if (id === chat) emit({ kind: 'end', type, device }); });
  return nativeEngine = engine;
}
process.once('disconnect', () => process.exit(0));
process.on('message', (message: unknown) => {
  if (!message || typeof message !== 'object' || !('chat' in message) || typeof message.chat !== 'number' ||
    !Number.isSafeInteger(message.chat) || message.chat >= 0 || !('id' in message) || typeof message.id !== 'number' ||
    !('op' in message) || typeof message.op !== 'string' || !operations.some(op => op === message.op) ||
    !('args' in message) || !Array.isArray(message.args) || message.args.length > 2) return;
  const id = message.id, target = BigInt(message.chat), op = message.op, args = message.args;
  work = work.then(async () => {
    try {
      if (chat !== undefined && chat !== target) throw new Error('unexpected call identity');
      chat = target;
      // The parent releases requests only after it has verified our runtime enums.
      const engine = openEngine();
      let value: unknown;
      switch (op) {
        case 'createCall': value = await engine.createCall(chat); break;
        case 'connect': await engine.connect(chat, String(args[0]), args[1] === true); break;
        case 'setStreamSources': await engine.setStreamSources(chat, args[0] as StreamMode, args[1] as MediaDescription); break;
        case 'playFile': {
          const source = args[0];
          if (!isPlaybackFile(source)) throw new Error('Invalid capture source.');
          const key = chat;
          player ??= new FramePump(engine, key, StreamDevice.MICROPHONE,
            (generation, failed) => emit({ kind: 'track-end', generation, failed }));
          if (source.video && !source.decoder && source.offset !== 0) throw new Error('Video must be prepared at its target offset.');
          await player.play(source, async () => {
            // The FIFO stays writable until the native reader has detached, so
            // FFmpeg completion cannot produce an EOF on a replacement camera.
            await closeCamera(engine, key);
            if (!source.video) {
              await engine.setStreamSources(key, StreamMode.CAPTURE, { microphone });
              return;
            }
            const { path, width, height, fps } = source.video;
            if (source.decoder) cameraPipe = await CameraPipe.open({
              path: source.path, offset: source.offset, decoder: source.decoder, video: { width, height, fps },
            });
            hasCamera = true;
            try {
              await engine.setStreamSources(key, StreamMode.CAPTURE, { microphone, camera: {
                mediaSource: cameraPipe ? MediaSource.SHELL : MediaSource.FILE, input: cameraPipe?.input ?? path,
                keepOpen: false, width, height, fps,
              } });
            } catch (error) { await closeCamera(engine, key).catch(() => {}); throw error; }
          });
          cameraPipe?.start(() => player?.fail(source.generation));
          break;
        }
        case 'detachTrack':
          await player?.detach();
          await closeCamera(engine, chat);
          break;
        case 'pause':
          value = player ? await player.pause() : await engine.pause(chat);
          if (value && player && hasCamera) await engine.pause(chat);
          break;
        case 'resume':
          if (player && hasCamera) await engine.resume(chat);
          value = player ? player.resume() : await engine.resume(chat);
          break;
        case 'stop':
          await player?.detach();
          cameraPipe?.stopProducer();
          try { await engine.stop(chat); }
          finally { await cameraPipe?.close(); cameraPipe = undefined; hasCamera = false; }
          break;
      }
      emit({ kind: 'answer', id, ok: true, value });
    } catch (error) { emit({ kind: 'answer', id, ok: false, error: safeError(error, false) }); }
  });
});
// Report actual addon exports, not the declaration file's enum ordinals.
emit({ kind: 'native-enums', values: {
  kindNormal: ConnectionKind.NORMAL, connected: ConnectionState.CONNECTED, failed: ConnectionState.FAILED,
  timedOut: ConnectionState.TIMEOUT, closed: ConnectionState.CLOSED, audio: StreamType.AUDIO,
  microphone: StreamDevice.MICROPHONE, capture: StreamMode.CAPTURE, file: MediaSource.FILE, external: MediaSource.EXTERNAL,
} });
