import { NTgCalls, LogLevel, setLogLevel, type MediaDescription, type StreamMode } from 'ntgcalls';
import { nativeLogLevel, operations } from './engine.js';

import { safeError } from '../log.js';

setLogLevel(LogLevel[nativeLogLevel(process.env.VM_NTGCALLS_LOG)]);
const engine = new NTgCalls();
let chat: bigint | undefined;
let work: Promise<void> = Promise.resolve();
const emit = (event: object) => { if (process.connected) process.send?.(event, () => {}); };
engine.onConnectionChange((id, state) => { if (id === chat) emit({ kind: 'connection', state }); });
engine.onStreamEnd((id, type, device) => { if (id === chat) emit({ kind: 'end', type, device }); });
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
      let value: unknown;
      switch (op) {
        case 'createCall': value = await engine.createCall(chat); break;
        case 'connect': await engine.connect(chat, String(args[0]), args[1] === true); break;
        case 'setStreamSources': await engine.setStreamSources(chat, args[0] as StreamMode, args[1] as MediaDescription); break;
        case 'pause': value = await engine.pause(chat); break;
        case 'resume': value = await engine.resume(chat); break;
        case 'stop': await engine.stop(chat); break;
      }
      emit({ kind: 'answer', id, ok: true, value });
    } catch (error) { emit({ kind: 'answer', id, ok: false, error: safeError(error, false) }); }
  });
});
