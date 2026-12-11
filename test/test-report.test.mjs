import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, symlink, rm, copyFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { formatTestReport, readTestReport, testReportRequest } from '../dist/modules/update/test-report.js';

const run = promisify(execFile);
const owner = { type:'user', id:42 };
const dm = { chat:{ type:'user', id:42 }, sender:owner, text:'/test@NextBot file' };
const source = { version:1, completed:'2026-12-11T00:00:00.000Z',
  counts:{tests:1,passed:1,failed:0,cancelled:0,skipped:0,todo:0},
  tests:[{status:'PASS',file:'test/pampa/pack.test.mjs',name:'Synthetic check',ms:14}] };

test('the real report command guard requires the exact incoming owner DM and this bot address', () => {
  assert.equal(testReportRequest(dm,42,['Nextbot']),true);
  assert.equal(testReportRequest({...dm,text:'/test'},42,[]),true);
  for (const message of [
    {...dm,chat:{type:'chat',chatType:'supergroup',id:-1001}},
    {...dm,chat:{type:'user',id:7}},
    {...dm,sender:{...owner,id:7}},
    {...dm,sender:{...owner,isDeleted:true}},
    {...dm,isOutgoing:true}, {...dm,isService:true},
    {...dm,text:'/test@OtherBot'}, {...dm,text:'/test /tmp/file'}
  ]) assert.equal(testReportRequest(message,42,['Nextbot']),false);
});

test('formats every validated row in IST and rejects partial reports and injected paths', () => {
  const out=formatTestReport(source,'a'.repeat(40)).toString();
  assert.match(out,/2026-12-11 05:30:00 IST/);
  assert.match(out,/Total: 1 \| Passed: 1/);
  assert.match(out,/GROUP TOOLS AND MODERATION \(1\/1 passed\)/);
  assert.match(out,/test\/pampa\/pack.test.mjs \(1\/1 passed\)/);
  assert.match(out,/1\. Synthetic check\n   Result: PASS \| Duration: 14 ms/);
  assert.equal(formatTestReport({...source,counts:{...source.counts,tests:2}}),undefined);
  assert.equal(formatTestReport({...source,tests:[{...source.tests[0],file:'/run/secrets/app'}]}),undefined);
  assert.equal(formatTestReport({...source,tests:[{...source.tests[0],name:'Injected\nLine'}]}),undefined);
});

test('release artifact reader ignores symlinks, oversized artifacts and malformed JSON',async t => {
  const dir=await mkdtemp(join(tmpdir(),'vm-test-report-reader-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'report.json'), link=join(dir,'link');
  await writeFile(file,JSON.stringify(source));
  await symlink(file,link);
  assert.match((await readTestReport(undefined,file)).toString(),/Synthetic check/);
  assert.equal(await readTestReport(undefined,link),undefined);
  await writeFile(file,'x'.repeat(2*1024*1024+1));
  assert.equal(await readTestReport(undefined,file),undefined);
  await writeFile(file,'{');
  assert.equal(await readTestReport(undefined,file),undefined);
});

test('Node reporter records the real PASS/FAIL/SKIP/TODO rows without raw test output or failure messages', async t => {
  const dir=await mkdtemp(join(tmpdir(),'vm-test-report-real-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  for(const folder of ['scripts','test']) await mkdir(join(dir,folder));
  await copyFile(new URL('../scripts/test-artifact-reporter.mjs',import.meta.url),join(dir,'scripts','reporter.mjs'));
  await writeFile(join(dir,'test','example.test.mjs'),[
    "import {test} from 'node:test';",
    "test('passed example',()=>console.error('raw-output-not-for-report'));",
    "test('failed example',()=>{throw Error('exception-text-not-for-report');});",
    "test.skip('skipped example');",
    "test.todo('todo example');"
  ].join('\n'));
  const env={...process.env};
  delete env.NODE_TEST_CONTEXT; // This is an independent Node runner, not a test worker.
  await assert.rejects(run(process.execPath,['--test','--test-reporter=./scripts/reporter.mjs','test/example.test.mjs'],
    {cwd:dir,env,timeout:5000}),{code:1});
  const data=(await readTestReport(undefined,join(dir,'dist','.vm-test-report.json'))).toString();
  assert.match(data,/Total: 4 \| Passed: 1 \| Failed: 1 \| Skipped: 1 \| TODO: 1/);
  for(const state of ['PASS','FAIL','SKIP','TODO']) assert.ok(data.includes('Result: '+state+' | Duration:'));
  assert.doesNotMatch(data,/raw-output-not-for-report|exception-text-not-for-report|vm-test-report-real/);
});

test('mixed reporter events are organized by category and file with failures summarized first', () => {
  const input = {
    ...source, counts:{tests:5,passed:3,failed:1,cancelled:0,skipped:1,todo:0},
    tests:[
      {status:'PASS',file:'test/voice.test.mjs',name:'voice baseline',ms:91},
      {status:'PASS',file:'test/pampa/pack.test.mjs',name:'pack okay',ms:83},
      {status:'SKIP',file:'test/media.test.mjs',name:'optional network check',ms:0},
      {status:'FAIL',file:'test/voice.test.mjs',name:'voice disconnected',ms:13},
      {status:'PASS',file:'test/media.test.mjs',name:'media baseline',ms:2},
    ]
  };
  const report = formatTestReport(input).toString();
  const [summary, details] = report.split('FULL RESULTS');
  assert.match(summary,/Media search and providers: 1\/2 passed · 1 skipped/);
  assert.match(summary,/Playback, Voice Chat and music features: 1\/2 passed · 1 failed/);
  assert.match(summary,/NEEDS ATTENTION\n  \[FAIL\] voice disconnected · test\/voice.test.mjs/);
  assert.ok(details.indexOf('test/media.test.mjs') < details.indexOf('test/voice.test.mjs'));
  assert.ok(details.indexOf('3. voice disconnected') < details.indexOf('4. voice baseline'));
  assert.deepEqual([...details.matchAll(/^(\d+)\. /gm)].map(m => Number(m[1])), [1,2,3,4,5]);
  assert.match(details,/1\. optional network check\n   Result: SKIP \| Duration: 0 ms\n\n2\. media baseline/);
});
