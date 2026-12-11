import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { formatIst } from '../../ui/clock.js';
import { ownerScope } from './controller.js';

const reportUrl = new URL('../../.vm-test-report.json', import.meta.url);
const maxBytes = 2 * 1024 * 1024;
const limit = 5000;
const statuses = ['PASS','FAIL','SKIP','TODO','CANCELLED'] as const;
type Status = typeof statuses[number];
const counter = { PASS:'passed',FAIL:'failed',SKIP:'skipped',TODO:'todo',CANCELLED:'cancelled' } as const;
const record = (data: unknown) => data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : undefined;

export function testReportRequest(message: Parameters<typeof ownerScope>[0] & { text: string; isService?: boolean },
  owner: number | undefined, usernames: readonly string[]) {
  const sender = ownerScope(message);
  if (!owner || message.isService || sender?.mode !== 'dm' || sender.userId !== owner) return false;
  const match = /^\/test(?:@([a-z0-9_]+))?(?:\s+file)?$/i.exec(message.text.trim());
  return !!match && (!match[1] || usernames.some(name => name.toLowerCase() === match[1]?.toLowerCase()));
}

export function formatTestReport(data: unknown, revision?: string): Buffer | undefined {
  const meta = record(data), counts = record(meta?.counts);
  if (!meta || meta.version !== 1 || typeof meta.completed !== 'string' || !counts ||
      !Array.isArray(meta.tests) || !meta.tests.length || meta.tests.length > limit || counts.tests !== meta.tests.length) return;
  const date = Date.parse(meta.completed);
  if (!Number.isFinite(date)) return;
  const tally: Record<Status, number> = {PASS:0,FAIL:0,SKIP:0,TODO:0,CANCELLED:0};
  const details: string[] = [];
  const files = new Set<string>();
  for (const entry of meta.tests) {
    const row = record(entry);
    if (!row || typeof row.status !== 'string' || !statuses.includes(row.status as Status) ||
        typeof row.file !== 'string' || (row.file !== '(runner)' && !/^test\/(?:pampa\/)?[A-Za-z0-9._-]+\.test\.mjs$/.test(row.file)) ||
        typeof row.name !== 'string' || !row.name || row.name.length > 350 ||
        /[\p{Cc}\p{Cf}]/u.test(row.name) || typeof row.ms !== 'number' || !Number.isSafeInteger(row.ms) || row.ms < 0 || row.ms > 86_400_000) return;
    const status = row.status as Status;
    tally[status]++;
    if (row.file !== '(runner)') files.add(row.file);
    const name = row.name.replace(/\b\d{5,}:[A-Za-z0-9_-]{20,}\b/g,'[redacted token]');
    details.push(String(details.length + 1).padStart(4) + '  ' + status.padEnd(9) + ' ' + row.ms + ' ms  ' + row.file + '  ' + name);
  }
  if (statuses.some(status => counts[counter[status]] !== tally[status])) return;
  const build = revision && /^[0-9a-f]{40}$/.test(revision) ? revision : 'Unmanaged build (no release ID)';
  return Buffer.from([
    'VenomMusic Next | Build test report',
    'Build: ' + build,
    'Test run finished: ' + formatIst(date),
    'Scope: npm test; saved when this release was built. This did not run tests on the live bot.',
    'Test files: ' + files.size,
    'Total: ' + details.length + ' | Passed: ' + tally.PASS + ' | Failed: ' + tally.FAIL +
      ' | Skipped: ' + tally.SKIP + ' | TODO: ' + tally.TODO + ' | Cancelled: ' + tally.CANCELLED,
    '', ...details, '',
  ].join('\n'), 'utf8');
}

export async function readTestReport(revision?: string, path: string | URL = reportUrl) {
  let file;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > maxBytes) return;
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) return;
    return formatTestReport(JSON.parse(bytes.subarray(0, offset).toString('utf8')), revision);
  } catch { return; }
  finally { await file?.close().catch(() => {}); }
}
