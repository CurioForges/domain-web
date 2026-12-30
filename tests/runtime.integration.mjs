import test from 'node:test';
import assert from 'node:assert/strict';
const base=process.env.ATELIER_WEB_TEST_URL;
const post=(route,data)=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
test('Native mounted Web: HTTP, independent operation tickets, genuine terminal IDs, static boundaries',{skip:!base,timeout:25000},async()=>{
 const health=await fetch(base+'/api/health');assert.equal(health.status,200);assert.equal((await health.json()).domain,'web');
 const registry=await(await fetch(base+'/api/handlers?domain=web')).json();assert.ok(registry.handlers.some(row=>row.target==='web.ping'));assert.ok(registry.handlers.every(row=>row.domain==='web'));
 const assembly=await(await fetch(base+'/api/assembly')).json();assert.equal(assembly.domains.find(d=>d.domain_id==='web').status,'active');
 const payload={target:'web.ping',message_type:'Ephemeral',params:{},data:{}};
 const [a,b]=await Promise.all([post('/api/handler-call',payload).then(r=>r.json()),post('/api/handler-call',payload).then(r=>r.json())]);
 assert.equal(a.status,'accepted');assert.equal(a.message_id,undefined);assert.notEqual(a.operation_id,b.operation_id);
 try{
  const [x,y]=await Promise.all([a,b].map(o=>post('/api/handler-result',{operation_id:o.operation_id,timeout:5}).then(r=>r.json())));
  assert.equal(x.receipt.status,'completed');assert.equal(y.receipt.status,'completed');assert.match(x.receipt.message_id,/^msg_/);assert.notEqual(x.receipt.message_id,y.receipt.message_id);assert.equal(x.receipt.data.domain,'web');
 }finally{await Promise.all([a,b].map(o=>post('/api/handler-forget',{operation_id:o.operation_id})));}
 const unknown=await post('/api/handler-call',{...payload,target:'web.no_such_handler'}).then(r=>r.json());
 try{const response=await post('/api/handler-result',{operation_id:unknown.operation_id,timeout:5});assert.equal(response.status,400);const error=await response.json();assert.equal(error.status,'target_invalid');assert.match(error.message_id,/^msg_/);}finally{await post('/api/handler-forget',{operation_id:unknown.operation_id});}
 assert.equal((await fetch(base+'/handlers')).status,200);assert.equal((await fetch(base+'/api/arbitrary')).status,404);assert.equal((await fetch(base+'/%2e%2e%2fserver.mjs')).status,403);assert.equal((await fetch(base+'/server.mjs')).status,404);assert.equal((await fetch(base,{method:'HEAD'})).status,200);
});
