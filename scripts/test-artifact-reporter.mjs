// Node 24 custom reporter: capture test metadata, not process output or error stacks.
import { globSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const report = fileURLToPath(new URL('../dist/.vm-test-report.json', import.meta.url));
const safePath = path => {
  if (typeof path !== 'string') return '(runner)';
  const name = relative(project, path).replaceAll('\\','/');
  return /^test\/(?:pampa\/)?[A-Za-z0-9._-]+\.test\.mjs$/.test(name) ? name : '(runner)';
};
export default async function* artifact(source) {
  const tests = [];
  let summary;
  for await (const { type, data } of source) {
    if (type === 'test:summary' && !data.file) summary = data;
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    if (data.details?.type === 'suite') continue;
    if (tests.length >= 5000) throw new Error('Test report exceeds its row limit.');
    const errorKind = data.details?.error?.failureType;
    const status = data.todo ? 'TODO' : data.skip ? 'SKIP' : type === 'test:pass' ? 'PASS' :
      ['cancelledByParent','testAborted','parentAlreadyFinished'].includes(errorKind) ? 'CANCELLED' : 'FAIL';
    tests.push({ status, file: safePath(data.file), name: String(data.name ?? '').slice(0, 350)
      .replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim() || '(unnamed test)',
      ms: Math.min(86_400_000, Math.max(0, Math.round(Number(data.details?.duration_ms) || 0))) });
  }
  const expected = globSync(['test/*.test.mjs', 'test/pampa/*.test.mjs'], { cwd: project });
  const finished = new Set(tests.map(row => row.file));
  if (!summary?.counts || !expected.length || !tests.length || expected.some(file => !finished.has(file)))
    throw new Error('No complete test report was generated.');
  const reportData = { version: 1, completed: new Date().toISOString(), tests,
    counts: Object.fromEntries(['tests','passed','failed','cancelled','skipped','todo'].map(key => [key, summary.counts[key]])) };
  await mkdir(dirname(report), {recursive:true});
  const temp = report + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(reportData) + '\n', { flag: 'wx', mode: 0o640 });
    await rename(temp, report);
  } finally { await rm(temp, {force:true}).catch(() => {}); }
}

