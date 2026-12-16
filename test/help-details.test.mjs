import test from 'node:test';
import assert from 'node:assert/strict';
import { commands } from '../dist/modules/music/access.js';
import { guides, requestedDetail } from '../dist/ui/music-help.js';
import { helpForInput, menuCard } from '../dist/ui/menus.js';
import { MenuSessions } from '../dist/modules/menu/sessions.js';
import { helpModules, helpQueryView } from '../dist/modules/pampa/ui/help.js';

const ctx = {assistantOnline:true,mediaConfigured:true,owner:false,inGroup:true};
const token = 'a1b2c3d4e5f67890';

test('every registered music command has syntax, role, context, real examples and a detailed card', () => {
  for (const name of [...commands, 'update', 'updatestatus']) {
    const entry = guides[name];
    assert.ok(entry, name);
    assert.match(entry.syntax, /^\/[a-z]+/);
    assert.ok(entry.permissions && entry.where, name);
    assert.ok(entry.examples.some(([line, purpose]) => line.startsWith('/') && purpose.length > 12), name);
    assert.ok(entry.notes.length > 0, name);
    const rich = helpForInput({}, {...ctx,owner:true,privateStatus:true,inGroup:false}, name, token);
    assert.equal((rich.match(/<aside><i>/g) ?? []).length, 3, name);
    assert.equal((rich.match(/<table bordered striped compact>/g) ?? []).length, 3, name);
    assert.match(rich, /Permissions/);
    assert.match(rich, /Back to Topic/);
    assert.match(rich, /<code>/);
  }
  assert.match(helpForInput({},ctx,'seek',token), /&lt;seconds, m:ss or h:mm:ss&gt;/);
  assert.match(helpForInput({},ctx,'end',token), /does not end the group/);
  assert.equal(requestedDetail('/np',false),'cmd_now');
  assert.equal(requestedDetail('endmusic',false),'cmd_end');
  assert.equal(requestedDetail('stop',false),undefined);
  assert.doesNotMatch(helpForInput({},ctx,'updatestatus',token), /numeric bot owner|systemd updater/);
  assert.match(menuCard('control',ctx,{},token), /vmnav:[a-f0-9]{16}:cmd_end/);
});

test('help detail callbacks keep existing owner, chat, message and user boundaries', () => {
  const sessions = new MenuSessions();
  const key = sessions.open(-123, 42);
  sessions.bind(key, 701);
  const actor = {chat:-123,actor:42,message:701,owner:false};
  assert.equal(sessions.claim('vmnav:'+key+':cmd_update',actor),null);
  assert.equal(sessions.claim('vmnav:'+key+':cmd_end',{...actor,message:702}),null);
  assert.equal(sessions.claim('vmnav:'+key+':cmd_end',{...actor,actor:43}),null);
  assert.equal(sessions.claim('vmnav:'+key+':cmd_unknown',actor),null);
  const result = sessions.claim('vmnav:'+key+':cmd_end',actor);
  assert.equal(result.page,'cmd_end');
  result.release();
  const owner = sessions.claim('vmnav:'+key+':cmd_update',{...actor,owner:true});
  assert.equal(owner.page,'cmd_update');
});

test('focused Pampa topics include context without adding unrelated syntax sections', () => {
  for (const module of helpModules) {
    const view = helpQueryView(module.sections[0].rows[0][0].match(/^\/[a-z]+/)[0]);
    const checklist = view.detailSections.at(-1);
    assert.equal(checklist.title,'Before you run it');
    assert.deepEqual(checklist.rows.map(row=>row[0]),['Works in','Permissions','Good to know']);
  }
  const filter = helpQueryView('stop');
  assert.match(filter.detailSections.at(-1).rows[2][1],/\/end stops music/);
  assert.equal(filter.lines[0], 'Usage for /stop');
});
