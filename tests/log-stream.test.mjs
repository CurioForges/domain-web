import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLogCards,flattenRelations,phaseInfo} from '../src/log-stream-model.mjs';
import {phaseInfo as sharedPhaseInfo} from '../src/log-model.mjs';
const row=(id,extra={})=>({id,ts:id,source_domain:'engines',component:'Test',message:'call text',phase:'call:start:id',level:'INFO',...extra});
const causal=(message_id,event_id,extra={})=>({message_id,event_id,...extra});
test('ordinary phase text never creates or ends a causal group',()=>{
 assert.equal(phaseInfo,sharedPhaseInfo);
 const cards=buildLogCards([row(1),row(2,{phase:'call:finish:id',message:'completed'})]);
 assert.equal(cards.length,2);
 assert.ok(cards.every(c=>c.mode==='record'&&!c.endedAt&&!c.outcome));
});
test('same authoritative message ID groups logs across domains, separate messages stay separate',()=>{
 const cards=buildLogCards([row(1,{causal:causal('a','e1')}),row(2,{source_domain:'tools',causal:causal('a','e2')}),row(3,{causal:causal('b','e3')})]);
 assert.equal(cards.length,2);
 assert.equal(cards.find(c=>c.messageId==='a').records.length,2);
 assert.equal(cards.find(c=>c.messageId==='b').records.length,1);
});
test('event identity deduplicates only same evidence, preserves identical text from different messages',()=>{
 const a=row(1,{causal:causal('a','e1')});
 const b=row(2,{causal:causal('b','e2'),ts:1});
 assert.equal(buildLogCards([a,{...a,id:10},b]).length,2);
});
test('progress has independent domain and key and does not decide a message terminal',()=>{
 const progress=[row(4,{key:'call:id',state:'completed',frac:1,ephemeral:true}),row(5,{source_domain:'tools',key:'call:id',state:'running',frac:0.2,ephemeral:true})];
 const cards=buildLogCards([row(1,{causal:causal('id','e1')})],{progress});
 assert.equal(cards.length,3);
 assert.equal(cards.filter(c=>c.mode==='progress').length,2);
 assert.equal(cards.find(c=>c.messageId==='id').outcome,undefined);
});
test('only verified parent edges determine relations, not timestamp, order or source',()=>{
 const nodes=[{message_id:'grandchild',source_message_id:'child',attribution:'verified'},{message_id:'root',attribution:'root',lifecycle:{status:'completed'}},{message_id:'child',source_message_id:'root',attribution:'verified',lifecycle:{status:'started'}},{message_id:'unverified',source_message_id:'root',attribution:'unverified'}];
 assert.deepEqual(flattenRelations(nodes).map(r=>[r.node.message_id,r.depth]),[['root',0],['child',1],['grandchild',2],['unverified',0]]);
 assert.equal(flattenRelations(nodes)[1].node.lifecycle.status,'started');
});
test('missing parent is not manufactured; next page can place existing child',()=>{
 const child={message_id:'child',source_message_id:'root',attribution:'verified',missing_parent:true};
 assert.deepEqual(flattenRelations([child]),[{node:child,depth:0}]);
 const root={message_id:'root',attribution:'root'};
 assert.deepEqual(flattenRelations([child,root]).map(x=>[x.node.message_id,x.depth]),[['root',0],['child',1]]);
});
test('filtering preserves the actual associated messages without guessing outcomes',()=>{
 const a=row(1,{causal:causal('x','e1'),message:'needle'});
 const b=row(2,{causal:causal('x','e2'),message:'else'});
 assert.equal(buildLogCards([a,b],{filters:{query:'needle'}})[0].records.length,2);
});
