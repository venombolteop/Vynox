import assert from 'node:assert/strict';
import { NTgCalls } from 'ntgcalls';
const group = -1001234567890n;
const engine = new NTgCalls();
const payload = JSON.parse(await engine.createCall(group));
try {
  assert.ok(Number.isInteger(payload.ssrc) && payload.ssrc);
  assert.ok(payload.ufrag && payload.pwd && payload.fingerprints?.length);
  console.log('NTgCalls native module loaded and generated a group-call payload. No Telegram connection was made.');
} finally { await engine.stop(group); }
