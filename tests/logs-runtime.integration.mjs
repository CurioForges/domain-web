import test from 'node:test';
import assert from 'node:assert/strict';
const base=process.env.ATELIER_WEB_TEST_URL;
test('Mounted Web receives genuine probe logs and reads the persisted record',{skip:!base,timeout:20000},async()=>{
 assert.equal((await fetch(base+'/api/logs?limit=2001')).status,400);
 const abort=new AbortController();let reading;try{
 const stream=await fetch(base+'/api/logs/stream',{signal:abort.signal});assert.equal(stream.status,200);let text='';const reader=stream.body.getReader();reading=(async()=>{try{while(true){const {done,value}=await reader.read();if(done)break;text+=new TextDecoder().decode(value);}}catch(e){if(!abort.signal.aborted)throw e;}})();
 const response=await fetch(base+'/api/probe',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(response.status,200);const receipt=await response.json();assert.match(receipt.message_id,/^msg_/);
 const deadline=Date.now()+10000;let record;while(Date.now()<deadline){const data=await(await fetch(base+'/api/logs?limit=20&keyword='+encodeURIComponent(receipt.message_id))).json();record=data.logs.find(row=>row.message.includes(receipt.message_id)&&row.id);if(record&&text.includes(receipt.message_id))break;await new Promise(r=>setTimeout(r,100));}
 assert.equal(record?.source_domain,'web');assert.equal(record?.layer,'WEB');assert.ok(text.includes(receipt.message_id));
 }finally{abort.abort();await reading;}
});
