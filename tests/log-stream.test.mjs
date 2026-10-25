import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLogCards} from '../src/log-stream-model.mjs';
const row=(ts,phase,extra={})=>({ts,phase,source_domain:'engines',component:'Test',level:'INFO',message:phase,...extra});
test('legacy download start/finish pairs despite newest-first history and filtering',()=>{
 const start=row(10,'start',{message:'start'}),end=row(33.7,'finish',{message:'download complete'});
 const [card]=buildLogCards([end,start],{filters:{query:'complete'}});
 assert.equal(card.startedAt,10);assert.equal(card.endedAt,33.7);assert.equal(card.records.length,2);
});
test('identity includes source, component and operation kind; no false cross-pairing',()=>{
 const cards=buildLogCards([row(1,'load:start:id'),row(2,'infer:start:id'),row(3,'load:finish:id'),row(4,'infer:finish:id'),row(5,'start',{source_domain:'other'})]);
 assert.equal(cards.length,3);assert.equal(cards.find(c=>c.kind==='load').endedAt,3);assert.equal(cards.find(c=>c.kind==='infer').startedAt,2);
});
test('batch owns child lifecycles and keeps raw evidence, not unrelated logs',()=>{
 const cards=buildLogCards([row(1,'batch:start:call'),row(2,'infer:start:a'),row(3,'infer:finish:a'),row(4,'infer:start:b'),row(5,'infer:finish:b'),row(6,'batch:finish:call'),row(3,'infer:start:other',{component:'Other'})]);
 assert.equal(cards.length,2);assert.equal(cards.find(c=>c.kind==='batch').records.length,6);
});
test('failed/cancelled batches stop their timers without successful labels',()=>{
 for(const [phase,outcome] of [['fail','failed'],['cancel','cancelled']]){
 const [card]=buildLogCards([row(1,'batch:start:c'),row(2,`batch:${phase}:c`)]);
 assert.equal(card.outcome,outcome);assert.equal(card.endedAt,2);
 }
});
test('idle engine or stopped domain closes orphan; old snapshot cannot close new work',()=>{
 const state={checked_at:10,domains:[{domain_id:'engines',status:'Active'}],engines:{active_calls:0,executions:[]}};
 const [card]=buildLogCards([row(1,'infer:start:c')],{runtime:state});assert.equal(card.outcome,'interrupted');assert.equal(card.estimatedEnd,true);
 assert.equal(buildLogCards([row(11,'infer:start:new')],{runtime:state})[0].endedAt,undefined);
 state.domains[0].status='Offline';state.engines=null;assert.equal(buildLogCards([row(1,'load:start:c')],{runtime:state})[0].outcome,'interrupted');
});
test('active matching execution stays running; different newer invocation does not keep orphan alive',()=>{
 const state={checked_at:10,domains:[{domain_id:'engines',status:'Active'}],engines:{active_calls:1,executions:[{component:'Test',started_at:0}]}};
 assert.equal(buildLogCards([row(1,'infer:start:c')],{runtime:state})[0].endedAt,undefined);
 state.engines.executions[0].started_at=5;assert.equal(buildLogCards([row(1,'infer:start:c')],{runtime:state})[0].outcome,'interrupted');
});
test('state query failure freezes timer as unknown, progress orphan does not animate',()=>{
 const [card]=buildLogCards([row(1,'infer:start:c')],{runtime:{checked_at:10,error:'offline'}});assert.equal(card.frozenAt,10);assert.equal(card.outcome,'unknown');
 const cards=buildLogCards([],{progress:[row(1,'',{ephemeral:true,key:'x',frac:.5})],runtime:{checked_at:10,engines:{active_calls:0}}});assert.equal(cards[0].record.interrupted,true);
});
test('historical batch audit restores real boundaries without changing original rows',()=>{
 const rows=[row(2,'infer:start:a'),row(3,'infer:finish:a'),row(4,'infer:start:b'),row(5,'infer:finish:b')];
 const original=JSON.stringify(rows);
 const [card]=buildLogCards(rows,{runtime:{invocations:[{call_id:'old',engine:'Test',batch_size:2,started_at:1,finished_at:6,status:'succeeded'}]}});
 assert.equal(card.kind,'batch');assert.equal(card.startedAt,1);assert.equal(card.endedAt,6);assert.equal(card.records.length,6);assert.equal(JSON.stringify(rows),original);
});
test('finish outside start window uses explicit measured duration, never guesses',()=>{
 const [card]=buildLogCards([row(100,'finish',{message:'下载完成 耗时=23.7s'})]);
 assert.equal(card.startedAt,76.3);assert.equal(card.durationSource,'log_message');
 assert.equal(buildLogCards([row(100,'finish')])[0].startedAt,undefined);
});
test('batch projects live counts to progress card, retains identity and raw child logs',()=>{
 const rows=[row(1,'batch:start:live',{message:'批量执行开始，共 4 项'}),row(2,'infer:start:a'),row(3,'infer:finish:a')];
 const options={runtime:{checked_at:3,engines:{active_calls:1,executions:[{call_id:'live',component:'Test',started_at:1,batch_size:4,completed_items:1}]}}};
 const [card]=buildLogCards(rows,options);assert.equal(card.mode,'progress');assert.equal(card.record.frac,.25);assert.equal(card.record.message,'1 / 4 项');assert.equal(card.entries.length,1);
 const [done]=buildLogCards([...rows,row(4,'batch:finish:live',{message:'共 4 项'})],options);
 assert.equal(done.key,card.key);assert.equal(done.record.done,true);assert.equal(done.record.frac,1);assert.equal(rows[0].key,undefined);
});
test('cancelled batch preserves partial progress and never becomes completed',()=>{
 const [card]=buildLogCards([row(1,'batch:start:c',{message:'共 10 项'}),row(3,'batch:cancel:c',{message:'共 10 项'})],{runtime:{invocations:[{call_id:'c',engine:'Test',batch_size:10,completed_items:2}]}});
 assert.equal(card.record.frac,.2);assert.equal(card.record.cancelled,true);assert.equal(card.record.done,false);
});
