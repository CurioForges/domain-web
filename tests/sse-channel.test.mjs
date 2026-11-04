import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import http from 'node:http';
import {SseChannel,eventTopics} from '../sse-channel.mjs';
function response(){return Object.assign(new EventEmitter(),{frames:[],destroyed:false,writableLength:0,writeHead(){},write(frame){this.frames.push(frame);return true;},destroy(){this.destroyed=true;this.emit('close');},end(){this.emit('close');}});}
test('default connection is heartbeat only; topics are explicit and invalid topics fail',()=>{
  const channel=new SseChannel();const res=response();channel.connect({},res,eventTopics(new URLSearchParams()));
  let encoded=0;const value={toJSON(){encoded++;return {};}};
  assert.equal(channel.publish('receipt',value),0);assert.equal(channel.publish('business',value),0);assert.equal(encoded,0);
  assert.deepEqual(res.frames,[': connected\n\n']);
  assert.throws(()=>eventTopics(new URLSearchParams('topics=observation')),e=>e.httpStatus===400);
  assert.throws(()=>eventTopics(new URLSearchParams('all=true')),e=>e.httpStatus===400);
  channel.close();assert.equal(channel.clients.size,0);assert.equal(channel.heartbeat,null);
});
test('one serialization per event and only subscribed clients receive it',()=>{
  const channel=new SseChannel();const a=response(),b=response(),other=response();
  for(const res of [a,b])channel.connect({},res,new Set(['receipt']));channel.connect({},other,new Set(['business']));
  let encoded=0;const value={toJSON(){encoded++;return {ok:true};}};
  assert.equal(channel.publish('receipt',value),2);assert.equal(encoded,1);assert.equal(a.frames.length,2);assert.equal(b.frames.length,2);assert.equal(other.frames.length,1);channel.close();
});
test('slow and throwing clients disconnect without buffering later frames or blocking healthy readers',()=>{
  const channel=new SseChannel();const slow=response(),broken=response(),healthy=response();
  for(const res of [slow,broken,healthy])channel.connect({},res);
  slow.write=frame=>{slow.frames.push(frame);slow.writableLength+=Buffer.byteLength(frame);return false;};broken.write=()=>{throw new Error('socket closed');};
  assert.equal(channel.publish('',{message:'one'}),2);assert.equal(slow.destroyed,false);assert.ok(broken.destroyed);assert.equal(channel.clients.size,2);
  for(let i=0;i<1024;i++)channel.publish('',{message:'x'.repeat(8192)});
  assert.equal(channel.clients.size,1);assert.equal(healthy.frames.length,1026);assert.ok(slow.destroyed);assert.ok(slow.frames.length<40);channel.close();
});
test('oversized live copies and existing socket backlog close only affected connections',()=>{
  const channel=new SseChannel();const res=response();channel.connect({},res);
  assert.equal(channel.publish('',{large:'x'.repeat(256*1024)}),0);assert.ok(res.destroyed);assert.equal(res.frames.length,1);assert.equal(channel.heartbeat,null);
  const queued=response();channel.connect({},queued);queued.writableLength=256*1024;
  assert.equal(channel.send(queued,'',{message:'snapshot'}),false);assert.ok(queued.destroyed);assert.equal(channel.clients.size,0);
});
test('response close/error reclaims client references, listeners and heartbeat',()=>{
  const channel=new SseChannel();for(const event of ['close','error']){const res=response();channel.connect({},res);res.emit(event);assert.equal(channel.clients.size,0);assert.equal(channel.heartbeat,null);assert.equal(res.listenerCount('close'),0);assert.equal(res.listenerCount('error'),0);}
});

test('a healthy HTTP reader receives a snapshot larger than the writable high water mark',async()=>{
  const channel=new SseChannel();
  const payload={messages:['x'.repeat(80*1024)]};
  let backpressured=false;
  const server=http.createServer((req,res)=>{
    channel.connect(req,res);
    const accepted=channel.send(res,'snapshot',payload);
    backpressured=res.writableNeedDrain;
    if(accepted)res.end();
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const response=await fetch(`http://127.0.0.1:${server.address().port}/`);
    assert.equal(response.status,200);
    const frames=await response.text();
    assert.ok(backpressured);
    assert.ok(frames.includes(`event: snapshot\ndata: ${JSON.stringify(payload)}\n\n`));
  }finally{
    channel.close();server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
});
