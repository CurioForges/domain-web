import test from 'node:test';
import assert from 'node:assert/strict';
import {invokeHandler} from '../src/showcase/invoke-handler.mjs';

test('one-shot workshop calls release native result slots after success, execution failure and wait timeout',async()=>{
  const original=globalThis.fetch;
  try{
    for(const outcome of ['completed','execution_failed','timeout']){
      const calls=[];
      globalThis.fetch=async(path,options)=>{
        const payload=JSON.parse(options.body);calls.push({path,payload});
        const value=path==='/api/handler-call'?{operation_id:'native-id'}:path==='/api/handler-result'?
          outcome==='completed'?{receipt:{data:{updated:true}}}:{status:outcome,error:outcome}:{forgotten:true};
        return {ok:path!=='/api/handler-result'||outcome==='completed',status:outcome==='timeout'?504:400,json:async()=>value};
      };
      if(outcome==='completed')assert.deepEqual(await invokeHandler('pipelines.video_term_edit',{row_id:'term-id'},'Durable'),{updated:true});
      else await assert.rejects(invokeHandler('pipelines.video_term_edit',{row_id:'term-id'},'Durable'),error=>error.status===outcome);
      assert.deepEqual(calls.map(c=>c.path),['/api/handler-call','/api/handler-result','/api/handler-forget']);
      assert.equal(calls[0].payload.message_type,'Durable');
      assert.deepEqual(calls[2].payload,{operation_id:'native-id'});
    }
  }finally{globalThis.fetch=original;}
});
