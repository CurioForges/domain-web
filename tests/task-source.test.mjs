import test from 'node:test';
import assert from 'node:assert/strict';
import {taskSourceError,taskSourceMetadata} from '../src/task-source.mjs';
import {probeTaskSource} from '../src/api/task-source.mjs';

test('video source syntax preserves local paths and http URLs while rejecting empty and unsafe schemes',()=>{
  for(const value of ['/data/jobs/a/source.mp4','data/input with spaces.mp4','https://www.youtube.com/watch?v=abc'])assert.equal(taskSourceError(value),'');
  for(const value of ['', '  ', undefined, 23, 'javascript:alert(1)','file:///data/a.mp4','https://', 'data:x', 'a\0b'])assert.ok(taskSourceError(value),String(value));
});

async function withReceipt(receipt,run){
  const previous=globalThis.fetch,calls=[];
  globalThis.fetch=async(path,init)=>{
    const data=JSON.parse(init.body);calls.push({path,data});
    if(path==='/api/handler-call')return{ok:true,json:async()=>({message_id:'probe-1'})};
    if(path==='/api/handler-result')return{ok:true,json:async()=>({receipt})};
    if(path==='/api/handler-forget')return{ok:true,json:async()=>({forgotten:true})};
    throw new Error('unexpected request '+path);
  };
  try{await run(calls);}finally{globalThis.fetch=previous;}
}

test('source probe uses one read-only Ephemeral call, waits for metadata and releases its receipt',async()=>{
  const metadata={ok:true,kind:'local',source:'/data/video.mp4',title:'实际视频',duration:12};
  await withReceipt({status:'completed',data:metadata},async calls=>{
    assert.deepEqual(await probeTaskSource('/data/video.mp4'),metadata);
    assert.deepEqual(calls.map(call=>call.path),['/api/handler-call','/api/handler-result','/api/handler-forget']);
    assert.deepEqual(calls[0].data,{target:'engines.probe_source',message_type:'Ephemeral',params:{},data:{source:'/data/video.mp4'}});
    assert.equal(calls[1].data.timeout,60);
  });
});

test('failed media access and malformed responses cannot be accepted as a verified source',async()=>{
  for(const data of [{ok:false,kind:'remote',source:'https://example.test/v',error:{code:'LOGIN_REQUIRED',message:'需要登录'}},{ok:true},{title:'no success flag'}]){
    await withReceipt({status:'completed',data},async()=>{await assert.rejects(probeTaskSource('https://example.test/v'));});
  }
});

test('waiting timeout continues on the same probe message without re-sending or creating a task',async()=>{
  const previous=globalThis.fetch,calls=[];let waits=0;
  globalThis.fetch=async(path,init)=>{
    const data=JSON.parse(init.body);calls.push({path,data});
    if(path==='/api/handler-call')return{ok:true,json:async()=>({message_id:'queued-probe'})};
    if(path==='/api/handler-forget')return{ok:true,json:async()=>({forgotten:true})};
    assert.equal(data.message_id,'queued-probe');
    if(++waits===1)return{ok:false,status:504,json:async()=>({status:'timeout',error:'still queued'})};
    return{ok:true,json:async()=>({receipt:{status:'completed',data:{ok:true,kind:'remote',source:'https://example.test/video',title:'video'}}})};
  };
  try{
    assert.equal((await probeTaskSource('https://example.test/video')).ok,true);
    assert.equal(calls.filter(row=>row.path==='/api/handler-call').length,1);
    assert.equal(waits,2);
    assert.equal(calls.at(-1).path,'/api/handler-forget');
  }finally{globalThis.fetch=previous;}
});

test('an execution failure cannot be accepted as successful metadata',async()=>{
  await withReceipt({status:'execution_failed',data:{ok:true,kind:'local',source:'/a.mp4',reason:'worker failed'}},async()=>{
    await assert.rejects(probeTaskSource('/a.mp4'),/worker failed/);
  });
});


test('verified source metadata stays at scheduler top level and never becomes output duration',()=>{
  assert.deepEqual(taskSourceMetadata({title:'  Actual title  ',thumbnail:'https://example.test/cover.jpg',duration:374}),{title:'Actual title',thumbnail:'https://example.test/cover.jpg',source_duration_sec:374});
  assert.deepEqual(taskSourceMetadata({title:null,thumbnail:null,duration:null}),{});
  assert.deepEqual(taskSourceMetadata({duration:true}),{});
  assert.deepEqual(taskSourceMetadata({duration:Infinity}),{});
});
