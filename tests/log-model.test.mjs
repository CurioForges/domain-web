import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeLogs,filterLogs,updateProgress,phaseInfo,phaseState,progressState} from '../src/log-model.mjs';
test('phase and progress presentation distinguish all protocol states',()=>{
  assert.equal(phaseState('start').label,'开始');
  assert.equal(phaseState('infer:finish:abc').label,'已完成');
  assert.equal(phaseState('custom').label,'阶段');
  assert.equal(phaseInfo('environment:build'),null);
  assert.equal(phaseState('environment:build').label,'阶段');
  assert.equal(phaseState('environment:start:build:failed').label,'开始');
  assert.equal(progressState({waiting:true,frac:.4}).label,'等待资源');
  assert.equal(progressState({frac:.42}).value,42);
  assert.equal(progressState({frac:null}).label,'处理中');
  assert.equal(progressState({done:true,waiting:true}).label,'已完成');
  assert.equal(progressState({frac:2}).value,100);
});
const row={ts:1.25,level:'INFO',layer:'ENGINES',component:'WhisperEngine',phase:'infer:start:a',message:'first\nsecond',id:null};
test('live progress replaces updates, retains bounded completion, and permits key reuse',()=>{
  const map=new Map();updateProgress(map,{key:'a',waiting:true});updateProgress(map,{key:'a',frac:.5});
  assert.equal(map.size,1);assert.equal(map.get('a').frac,.5);
  updateProgress(map,{key:'a',done:true});assert.equal(map.get('a').done,true);
  for(let i=0;i<40;i++)updateProgress(map,{key:String(i),done:true});
  assert.equal(map.size,32);assert.equal(map.has('a'),false);
  for(let i=0;i<140;i++)updateProgress(map,{key:'active'+i});
  assert.equal(map.size,160);
  updateProgress(map,{key:'39',frac:0});assert.equal(map.get('39').done,undefined);
});
test('history catch-up deduplicates streamed records and restores persistent ID',()=>{
  const map=new Map();mergeLogs(map,[row],'stream');const result=mergeLogs(map,[{...row,id:17}],'history');
  assert.equal(result.rows.length,1);assert.equal(result.rows[0].id,17);assert.equal(result.rows[0].seen_live,true);
  mergeLogs(map,[row],'stream');assert.equal([...map.values()][0].id,17);
});
test('bounded history keeps newest records and reports eviction',()=>{
  const map=new Map();const result=mergeLogs(map,[row,{...row,ts:3},{...row,ts:2}],'history',2);
  assert.equal(result.removed,1);assert.deepEqual(result.rows.map(r=>r.ts),[2,3]);assert.equal(map.size,2);
});
test('field filtering and multiline keyword search use real log fields',()=>{
  const rows=[row,{...row,ts:2,level:'ERROR',component:'DemucsEngine'}];
  assert.equal(filterLogs(rows,{level:'ERROR',layer:'ENGINES',component:'DemucsEngine',query:'SECOND'}).length,1);
  assert.equal(filterLogs(rows,{layer:'TASK'}).length,0);
});
test('origin distinguishes otherwise identical records and supports unknown history',()=>{
  const map=new Map();const result=mergeLogs(map,[row,{...row,source_domain:'engines'},{...row,source_domain:'task'}],'history');
  assert.equal(result.rows.length,3);
  assert.equal(filterLogs(result.rows,{source:'engines'}).length,1);
  assert.equal(filterLogs(result.rows,{source:'unknown'}).length,1);
});

test('level filtering is case-insensitive: kernel stores lowercase levels from the SDK',()=>{
  const rows=[
    {id:1,ts:1,level:'info',source_domain:'web',message:'a'},
    {id:2,ts:2,level:'warn',source_domain:'web',message:'b'},
    {id:3,ts:3,level:'error',source_domain:'web',message:'c'},
  ];
  assert.equal(filterLogs(rows,{level:'INFO'}).length,1);
  assert.equal(filterLogs(rows,{level:'WARNING'}).length,1);
  assert.equal(filterLogs(rows,{level:'ERROR'}).length,1);
  assert.equal(filterLogs(rows,{level:'WARN'}).length,1);
  assert.equal(filterLogs(rows,{level:''}).length,3);
});
