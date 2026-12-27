import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { PlayerGames } from '../dist/modules/lab/player-games.js';

const solveMath = prompt => {
  const m = /^(\d+) (×|\+) (\d+) (×|\+) (\d+)$/.exec(prompt);
  assert.ok(m);
  const [a,b,c] = [m[1],m[3],m[5]].map(Number);
  return m[2]==='×' ? a*b+c : a+b*c;
};

test('server-generated math rounds score correct answers once, never expose expected answer, and stay private by default',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    let now=1000; const svc=new PlayerGames(db,()=>now);
    const challenge=svc.start(10,'math');
    assert.equal(challenge.answer,undefined);
    const answer=solveMath(challenge.prompt); now+=1200;
    assert.throws(()=>svc.finish(11,challenge.id,answer),/expired/);
    const finished=svc.finish(10,challenge.id,answer);
    assert.equal(finished.correct,true);assert.ok(finished.score>=100 && finished.score<=150);
    assert.deepEqual(finished.leaderboard.math,[]);assert.equal(finished.enabled,false);
    assert.deepEqual(finished.scores.find(s=>s.game==='math'),{game:'math',best:finished.score,played:1});
    assert.throws(()=>svc.finish(10,challenge.id,answer),/expired/);
    const wrong=svc.start(10,'math'); now+=1000;
    const second=svc.finish(10,wrong.id,solveMath(wrong.prompt)+1);
    assert.equal(second.score,0);assert.equal(second.correct,false);
    assert.equal(second.scores.find(s=>s.game==='math').best,finished.score);
    assert.equal(second.scores.find(s=>s.game==='math').played,2);
  } finally {db.close()}
});

test('pattern round validates timing and shape, scores exact sequence, expires and supersedes prior rounds',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    let now=1000; const svc=new PlayerGames(db,()=>now);
    const challenge=svc.start(20,'pattern');
    assert.equal(challenge.sequence.length,5);
    assert.ok(challenge.sequence.every(n=>n>=1&&n<=4));
    const original=[...challenge.sequence];
    challenge.sequence[0]=0;
    assert.throws(()=>svc.finish(20,challenge.id,original),/Wait/);
    now=challenge.revealUntil;
    assert.throws(()=>svc.finish(20,challenge.id,[1,2]),/five tiles/);
    assert.equal(svc.finish(20,challenge.id,original).correct,true);
    const old=svc.start(20,'math'), newer=svc.start(20,'pattern');
    assert.throws(()=>svc.finish(20,old.id,solveMath(old.prompt)),/expired/);
    now=newer.expires;
    assert.throws(()=>svc.finish(20,newer.id,newer.sequence),/expired/);
    assert.throws(()=>svc.start(20,'invalid'),/Unknown game/);
  } finally {db.close()}
});

test('leaderboard is opt-in, public rows contain only alias and best score, collisions and impersonation are prevented, opt-out and scores survive restart',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    let now=1000; const svc=new PlayerGames(db,()=>now);
    assert.throws(()=>svc.profile(10,{enabled:true,alias:'bad <tag>'}),/Alias/);
    assert.throws(()=>svc.profile(10,{enabled:true,alias:'Admin-01'}),/official/);
    svc.profile(10,{enabled:true,alias:'Nebula_1'});
    assert.throws(()=>svc.profile(11,{enabled:true,alias:'nebula_1'}),/taken/);
    const first=svc.start(10,'math'); const result=svc.finish(10,first.id,solveMath(first.prompt));
    const rows=svc.dashboard(11).leaderboard.math;
    assert.deepEqual(rows,[{alias:'Nebula_1',score:result.score}]);
    svc.profile(11,{enabled:true,alias:'Nova-2'});
    const next=svc.start(11,'math'); now+=5000;svc.finish(11,next.id,solveMath(next.prompt));
    assert.equal(svc.dashboard(20).leaderboard.math.length,2);
    const restarted=new PlayerGames(db,()=>now);
    assert.equal(restarted.dashboard(10).scores.find(s=>s.game==='math').best,result.score);
    restarted.profile(10,{enabled:false});
    assert.deepEqual(restarted.dashboard(11).leaderboard.math.map(s=>s.alias),['Nova-2']);
    assert.equal(restarted.dashboard(10).alias,null);
    assert.equal(restarted.dashboard(10).scores.find(s=>s.game==='math').played,1);
  } finally {db.close()}
});

test('mutation limiter rejects excessive rounds and recovers after a minute',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    let now=1000;const svc=new PlayerGames(db,()=>now);
    for(let i=0;i<24;i++)svc.start(10,'math');
    assert.throws(()=>svc.start(10,'math'),/Slow down/);
    now+=60_000;
    assert.ok(svc.start(10,'math').id);
  }finally{db.close()}
});

test('trivia, rhythm and scramble rounds validate answers, hide secrets and persist across a CHECK-migration restart',()=>{
  const answers=new Map([
    ['How many semitones are in an octave?','12'],['Which instrument has 88 keys?','Piano'],
    ['What does BPM measure?','Tempo'],['Which note is the tonic of C major?','C'],
    ['How many strings does a standard guitar have?','6'],['What is a group of four musicians called?','Quartet'],
    ['Which composer wrote the Ninth Symphony?','Beethoven'],['What is the rapid alternation of two notes called?','Tremolo'],
    ['Which clef is used for bass instruments?','Bass clef'],['What does "forte" mean in music?','Loud'],
    ['What does "piano" mean as a dynamic marking?','Soft'],['How many lines are on a standard musical staff?','5'],
    ['Which instrument is played with a bow?','Violin'],['What is the main melody of a song often called?','Lead vocal'],
    ['Which genre originated in New Orleans?','Jazz'],['What is a repeated section of a song called?','Chorus'],
    ['Which device mixes and shapes audio signals?','Mixer'],['What is the interval between two notes sounding together?','Harmony'],
    ['How many beats are in common 4/4 time per bar?','4'],['Which software term means recording audio in layers?','Multitracking'],
  ]);
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE game_scores(user INTEGER NOT NULL, game TEXT NOT NULL CHECK(game IN ('pattern','math')),
    best INTEGER NOT NULL, played INTEGER NOT NULL, PRIMARY KEY(user,game)) STRICT;`);
  try {
    let now=1000;const svc=new PlayerGames(db,()=>now);
    const trivia=svc.start(30,'trivia');
    assert.equal(trivia.answer,undefined);assert.equal(trivia.options.length,4);
    assert.throws(()=>svc.finish(30,trivia.id,99),/Choose one/);
    svc.finish(30,trivia.id,0);
    const trivia2=svc.start(30,'trivia');
    const triviaIndex=trivia2.options.indexOf(answers.get(trivia2.prompt));
    assert.ok(triviaIndex>=0);
    assert.equal(svc.finish(30,trivia2.id,triviaIndex).correct,true);
    const rhythm=svc.start(30,'rhythm');
    assert.equal(rhythm.taps,4);assert.ok(rhythm.intervalMs>=450);
    assert.throws(()=>svc.finish(30,rhythm.id,[0]),/Tap the beat/);
    const rhythm2=svc.start(30,'rhythm');
    const offsets=[0,rhythm2.intervalMs,rhythm2.intervalMs*2,rhythm2.intervalMs*3].map(x=>x+500);
    const rhythmResult=svc.finish(30,rhythm2.id,offsets);
    assert.equal(rhythmResult.correct,true);assert.ok(rhythmResult.score>=100);
    const scramble=svc.start(30,'scramble');
    assert.equal(scramble.answer,undefined);assert.ok(scramble.scrambled.length>=3);
    assert.throws(()=>svc.finish(30,scramble.id,123),/unscrambled word/);
    assert.equal(svc.finish(30,scramble.id,'NOT_A_WORD').correct,false);
    const restarted=new PlayerGames(db,()=>now);
    const board=restarted.dashboard(30);
    assert.equal(board.scores.length,5);
    assert.ok(board.scores.find(s=>s.game==='trivia').played>=2);
    assert.ok(board.scores.find(s=>s.game==='rhythm').best>=100);
    assert.equal(board.scores.find(s=>s.game==='scramble').played,1);
    assert.ok(Array.isArray(board.leaderboard.scramble));
  } finally {db.close()}
});
