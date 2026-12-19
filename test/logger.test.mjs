import test from 'node:test';
import assert from 'node:assert/strict';
import { createLogger, describeError, formatLog } from '../dist/logger.js';

test('scoped logger filters levels and formats one bounded line', () => {
  const lines = [];
  const log = createLogger('bot', { level: 'info', sink: (level, line) => lines.push([level, line]), now: () => new Date('2026-01-02T03:04:05.000Z') });
  log.debug('hidden');
  log.info('ready');
  log.warn('retrying', new Error('timeout\nforged line'), { attempts: 2, ignored: undefined });
  assert.equal(lines.length, 2);
  assert.equal(lines[0][0], 'info');
  assert.equal(lines[0][1], '2026-01-02T03:04:05.000Z INFO [bot] ready');
  assert.match(lines[1][1], /WARN \[bot\] retrying \| error="Error: timeout forged line" \| attempts=2$/);
  assert.equal(lines[1][1].includes('ignored'), false);
});

test('error descriptions include codes and bounded cause chains without dumping objects', () => {
  const cause = Object.assign(new TypeError('token=secret should stay bounded'), { code: 'E_CAUSE' });
  const error = Object.assign(new Error('request failed'), { code: 'E_FAIL', cause });
  const text = describeError(error);
  assert.match(text, /^Error \[E_FAIL\]: request failed <- TypeError \[E_CAUSE\]: token=secret/);
  const circular = new Error('loop');
  circular.cause = circular;
  assert.match(describeError(circular), /circular cause/);
  assert.equal(describeError({ secret: 'value' }), 'Error');
  assert.equal(describeError({ name: 'RpcError', code: 400, message: 'BAD' }), 'RpcError [400]: BAD');
  assert.equal(describeError('plain\ntext'), 'plain text');
  assert.ok(formatLog('warn', 'scope', 'x'.repeat(500)).length < 600);
});

test('a failing sink cannot break the caller and silent level suppresses output', () => {
  const broken = createLogger('broken', { level: 'debug', sink: () => { throw new Error('sink failed'); } });
  assert.doesNotThrow(() => broken.error('still safe', new Error('primary')));
  const silent = [];
  createLogger('silent', { level: 'silent', sink: (_level, line) => silent.push(line) }).error('ignored');
  assert.equal(silent.length, 0);
});
