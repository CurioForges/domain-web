import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLogCards,phaseInfo} from '../src/log-stream-model.mjs';
import {phaseInfo as sharedPhaseInfo} from '../src/log-model.mjs';
const row=(id,causal={},other={})=>({id,ts:id,source_domain:'engines',component:'Test',message:'text '+id,phase:'call:start:id',level:'INFO',causal:{event:'log',event_id:'e'+id,...causal},...other});
const group=(id,group_id,parent_group_id=null,extra={})=>row(id,{group_id,parent_group_id,...extra});
const children=card=>card.entries.filter(e=>e.groupId);
test('plain phase text never creates or ends a group',()=>{
 assert.equal(phaseInfo,sharedPhaseInfo);
 const cards=buildLogCards([row(1),row(2,{}, {phase:'call:finish:id'})]);
 assert.equal(cards.length,2);assert.ok(cards.every(c=>c.mode==='record'&&!c.endedAt&&!c.outcome));
});
test('group IDs rather than message or period IDs own aggregation',()=>{
 const a=group(1,'a',null,{message_id:'m',period_id:'p'});
 const b=group(2,'b','a',{message_id:'m',period_id:'p'});
 const c=group(3,'b','a',{message_id:'m',period_id:'p'});
 const [root]=buildLogCards([c,b,a]);
 assert.equal(root.groupId,'a');assert.equal(children(root)[0].groupId,'b');assert.deepEqual(children(root)[0].records.map(r=>r.id),[3,2]);
});
test('silent ancestors, mixed direct and indirect tool calls, late parent, and no source edge guessing',()=>{
 const a=group(1,'a'),b=group(2,'b','a'),c=group(3,'c','b');
 const direct=group(4,'direct','b',{source_message_id:'b'});
 const indirect=group(5,'indirect','c',{source_message_id:'c'});
 const silent=group(6,'silent','a',{source_message_id:'invisible'});
 const missing=group(7,'missing','not-loaded',{source_message_id:'b'});
 const roots=buildLogCards([missing,indirect,silent,direct,c,b,a]);
 assert.equal(roots.length,2);assert.equal(roots[0].groupId,'missing');
 assert.deepEqual(children(roots[1]).map(g=>g.groupId),['silent','b']);
 assert.deepEqual(children(children(roots[1])[1]).map(g=>g.groupId),['direct','c']);
 assert.deepEqual(children(children(children(roots[1])[1])[1]).map(g=>g.groupId),['indirect']);
 const later=buildLogCards([missing,group(8,'not-loaded','a'),a]);
 assert.equal(children(children(later[0])[0])[0].groupId,'missing');
});
test('event identity deduplicates live/history, identical text from two logs remains',()=>{
 const a=group(1,'a'),same={...a,id:10},b={...group(2,'a'),message:a.message,ts:a.ts};
 assert.equal(buildLogCards([a,same,b])[0].records.length,2);
});
test('ordinary records and child groups interleave newest first and filter retains ancestors',()=>{
 const roots=buildLogCards([group(1,'a'),group(2,'b','a'),group(3,'a'),group(4,'b','a')],{filters:{query:'text 4'}});
 assert.equal(roots.length,1);assert.equal(roots[0].groupId,'a');
 assert.deepEqual(roots[0].entries.map(e=>e.record.id),[4,3,1]);
});
test('structural events never create or enrich cards, progress remains independent',()=>{
 const status=row(1,{event:'message_status',group_id:'a',status:'completed'});
 const log=group(2,'a');
 const progress=[row(3,{}, {key:'call:id',state:'completed',frac:1,ephemeral:true}),row(4,{}, {source_domain:'tools',key:'call:id',state:'running',frac:0.2,ephemeral:true})];
 assert.equal(buildLogCards([status]).length,0);
 const cards=buildLogCards([status,log],{progress});
 assert.equal(cards.length,3);assert.equal(cards.filter(c=>c.mode==='progress').length,2);
 const card=cards.find(c=>c.groupId==='a');assert.equal(card.records.length,1);assert.equal(card.outcome,undefined);
});
