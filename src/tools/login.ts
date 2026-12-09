import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { TelegramClient } from '@mtcute/node';
import { config } from '../config/env.js';

process.umask(0o077);
const cfg = config();
await mkdir(cfg.stateDir, { recursive: true, mode: 0o700 });
const assistant = new TelegramClient({ apiId: cfg.apiId, apiHash: cfg.apiHash, storage: join(cfg.stateDir, 'assistant.session') });
try {
  const account = await assistant.start();
  if (account.isBot) throw new Error('Assistant must be your dedicated test user account, not a bot.');
  // Cache just enough peer references inside the new assistant's local session.
  let found = 0;
  if (cfg.scope.warmChats.size) for await (const d of assistant.iterDialogs({ limit: 80 })) {
    if (cfg.scope.warmChats.has(d.peer.id)) found++;
    if (found === cfg.scope.warmChats.size) break;
  }
  console.log('Local test assistant authorized. Test groups found: ' + found);
} finally { await assistant.destroy(); }
