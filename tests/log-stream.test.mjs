import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLogCards,phaseInfo} from '../src/log-stream-model.mjs';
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
test('only verified parent edges nest, missing parents and unverified children stay visible',()=>{
 const root=row(1,{causal:causal('r','r',{attribution:'root'})});
 const child=row(2,{causal:causal('c','c',{attribution:'verified',source_message_id:'r'})});
 const uncertain=row(3,{causal:causal('u','u',{attribution:'unverified',source_message_id:'r'})});
 const missing=row(4,{causal:causal('m','m',{attribution:'verified',source_message_id:'missing'})});
 const cards=buildLogCards([child,root,uncertain,missing]);
 assert.equal(cards.length,3);assert.deepEqual(cards.find(card=>card.messageId==='r').entries.map(item=>item.messageId),['c']);
 assert.ok(cards.find(card=>card.messageId==='u'));assert.ok(cards.find(card=>card.messageId==='m'));
});
test('filtering preserves the actual associated messages without guessing outcomes',()=>{
 const a=row(1,{causal:causal('x','e1'),message:'needle'});
 const b=row(2,{causal:causal('x','e2'),message:'else'});
 assert.equal(buildLogCards([a,b],{filters:{query:'needle'}})[0].records.length,2);
});

import {causalCardFacts,projectCausalChildren} from '../src/log-stream-model.mjs';
test('verified parent card contains matching child and remains visible under child filter',()=>{
 const root=row(1,{causal:causal('root','r',{attribution:'root'}),message:'parent'});
 const child=row(2,{causal:causal('child','c',{attribution:'verified',source_message_id:'root'}),message:'child'});
 const [card]=buildLogCards([root,child],{filters:{query:'child'}});
 assert.equal(card.messageId,'root');assert.equal(card.entries[0].messageId,'child');
});
test('period association uses the kernel period identity and generation only',()=>{
 const rows=[row(1,{causal:causal('r','1',{event:'period_start',period_instance:7,period_name:'load',producer_generation:2,kernel_instance:'k'})}),row(2,{causal:causal('r','2',{event:'period_finish',period_instance:7,scope_status:'completed',producer_generation:2,kernel_instance:'k'})}),row(3,{causal:causal('r','3',{event:'period_start',period_instance:8,producer_generation:2,kernel_instance:'k'})}),row(4,{message:'visible',causal:causal('r','4',{event:'log',period_instance:8,producer_generation:2,kernel_instance:'k'})})];
 const child={messageId:'c',records:[row(9)],record:row(9),node:{attribution:'verified',source_period_instance:7,source_generation:2}};
 const unrelated={messageId:'u',records:[row(10)],record:row(10),node:{attribution:'verified',source_period_instance:7,source_generation:3}};
 const result=projectCausalChildren(rows,[child,unrelated],[{message_id:'r',period_instance:8}]);
 assert.equal(result.periods[0].children[0],child);assert.equal(result.children[0],unrelated);
 assert.equal(result.periods[0].endedAt,2);assert.equal(result.periods[1].endedAt,undefined);
 assert.equal(result.periods[1].outcome,'unknown');
});
test('terminal parent status neither closes child nor changes independent period status',()=>{
 const terminal={status:'completed',receipt_timestamp:2000,sequence:9};
 assert.equal(causalCardFacts({lifecycle:terminal},[]).outcome,'completed');
 assert.equal(causalCardFacts({lifecycle:{status:'started',receipt_timestamp:3000}},[]).outcome,'unknown');
 assert.equal(causalCardFacts({event:'log'},[]).endedAt,undefined);
});

test('infrastructure and other lifecycle-only messages cannot spawn cards or follow-up historical queries',()=>{
 const queryStatus=row(1,{source_domain:'kernel',component:'message',message:'message_status',causal:causal('read','e1',{event:'message_status',source_domain:'web',target:'kernel.logger',status:'completed'})});
 const businessStatus=row(2,{causal:causal('b','e2',{event:'message_status',status:'completed',receipt_timestamp:2000})});
 assert.equal(buildLogCards([queryStatus,businessStatus]).length,0);
 const ordinary=row(3,{source_domain:'engines',component:'Test',message:'ordinary output',causal:causal('b','e3',{event:'log'})});
 const [card]=buildLogCards([queryStatus,businessStatus,ordinary]);
 assert.equal(card.messageId,'b');assert.equal(card.record.message,'ordinary output');
 assert.equal(causalCardFacts(card.node,card.records).outcome,'completed');
});

test('expanded card projects ordinary logs only, not structural receipts or empty periods',()=>{
 const rows=[
  row(1,{causal:causal('m','1',{event:'submission'})}),
  row(2,{causal:causal('m','2',{event:'message_status',status:'completed'})}),
  row(3,{causal:causal('m','3',{event:'handler_enter'})}),
  row(4,{message:'ordinary',causal:causal('m','4',{event:'log'})}),
  row(5,{causal:causal('m','5',{event:'period_start',period_instance:1,producer_generation:2})}),
  row(6,{causal:causal('m','6',{event:'period_finish',period_instance:1,producer_generation:2})}),
 ];
 const eventOnly={messageId:'e',node:{attribution:'verified'},records:[row(8,{causal:causal('e','8',{event:'submission'})})]};
 const result=projectCausalChildren(rows,[eventOnly]);
 assert.deepEqual(result.rows.map(r=>r.message),['ordinary']);assert.equal(result.periods.length,0);assert.equal(result.children.length,0);
});
