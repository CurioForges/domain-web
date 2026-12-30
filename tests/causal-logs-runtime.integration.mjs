import test from 'node:test';
import assert from 'node:assert/strict';
const base=process.env.ATELIER_WEB_TEST_URL;
const anchor=process.env.ATELIER_CAUSAL_ANCHOR;
test('real mounted Web preserves causal relation cursor and separately reads node evidence',{skip:!base||!anchor,timeout:20000},async()=>{
 const query=async p=>{const r=await fetch(base+'/api/logs?'+new URLSearchParams(p));assert.equal(r.status,200);return r.json();};
 const nodes=new Map();let cursor=null,hasMore=true,pages=0;
 while(hasMore){
   const page=await query({message_id:anchor,relation:'subtree',limit:'5',...(cursor?{relation_cursor:cursor}:{})});
   assert.equal(page.coverage,'observed');
   for(const n of page.nodes){assert.ok(!nodes.has(n.message_id));nodes.set(n.message_id,n);}
   hasMore=page.has_more;cursor=page.next_relation_cursor;assert.ok(!hasMore||cursor);assert.ok(++pages<100);
 }
 assert.ok(nodes.has(anchor));assert.ok(nodes.size>1);assert.ok([...nodes.values()].some(n=>n.source_message_id&&n.attribution==='verified'));
 const detail=await query({message_id:anchor,limit:'5'});
 assert.equal(detail.coverage,'observed');assert.ok(detail.logs.every(r=>r.causal?.message_id===anchor));assert.ok(detail.logs.some(r=>r.causal.event==='message_status'));
 if(detail.has_more){const more=await query({message_id:anchor,limit:'5',before_id:String(detail.next_before_id)});assert.ok(more.logs.every(r=>r.id<detail.next_before_id));}
 console.log(JSON.stringify({pages,nodes:nodes.size,detail:detail.logs.length}));
});
