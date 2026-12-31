import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLogCards} from '../src/log-stream-model.mjs';
const base=process.env.ATELIER_WEB_TEST_URL,keyword=process.env.ATELIER_CAUSAL_KEYWORD;
test('mounted Web reads actual ordinary logs and projects only kernel group relationships',{skip:!base||!keyword},async()=>{
 const page=await fetch(base+'/api/logs?'+new URLSearchParams({keyword,limit:'200'}));
 assert.equal(page.status,200);const {logs}=await page.json();
 assert.ok(logs.length>0);assert.ok(logs.every(r=>r.causal?.event==='log'&&r.causal.group_id));
 assert.equal((await fetch(base+'/api/logs?relation=children')).status,400);
 const projected=new Map(),rows=[];
 const visit=(card,parent=null)=>{
   assert.ok(!projected.has(card.groupId));projected.set(card.groupId,parent);
   for(const entry of card.entries){
     if(entry.groupId)visit(entry,card.groupId);
     else rows.push(entry.record.causal.event_id);
   }
 };
 buildLogCards(logs).forEach(c=>visit(c));
 assert.equal(rows.length,logs.length);assert.equal(new Set(rows).size,logs.length);
 for(const row of logs)assert.equal(projected.get(row.causal.group_id),row.causal.parent_group_id);
 console.log(JSON.stringify({actualLogs:logs.length,groups:projected.size,roots:[...projected.values()].filter(p=>p==null).length}));
});
