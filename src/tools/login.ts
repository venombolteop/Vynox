import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { TelegramClient } from '@mtcute/node';
import { config } from '../config/env.js';

process.umask(0o077);
const cfg = config();
if (cfg.assistantSessionFile) {
  throw new Error('String session mode is selected. Start Next directly, or unset VM_ASSISTANT_SESSION_FILE to authorize a local SQLite session.');
}
await mkdir(cfg.stateDir, { recursive: true, mode: 0o700 });
const assistant = new TelegramClient({ apiId: cfg.apiId, apiHash: cfg.apiHash, storage: join(cfg.stateDir, 'assistant.session') });
try {
  const account = await assistant.start();
  if (account.isBot) throw new Error('Assistant must be your dedicated test user account, not a bot.');
  console.log('Local test assistant authorized.');
} finally { await assistant.destroy(); }
