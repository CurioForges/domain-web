import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {KernelObservation} from '../kernel-observation.mjs';
test('native history uses SDK log/progress queries and preserves failures',async()=>{
  let callback;const calls=[];
  const domain={onLog(fn){callback=fn;},async queryLogs(options){calls.push(options);return {logs:[{id:1,message:'real'}]};},async queryProgress(){return {progress:[{key:'task',frac:0.5}]};}};
  const view=new KernelObservation(domain);
  const result=await view.history(new URLSearchParams('limit=100'));
  assert.deepEqual(calls,[{limit:100}]);assert.equal(result.logs[0].id,1);assert.equal(result.active_progress[0].key,'task');
  const writes=[];const res=Object.assign(new EventEmitter(),{writeHead(){},write(text){writes.push(text);return true;},end(){},destroy(){}});view.channel.connect({},res);callback({message:'pushed'});assert.match(writes[1],/pushed/);view.close();
  await assert.rejects(view.history(new URLSearchParams('limit=2001')),e=>e.httpStatus===400);
  domain.queryLogs=async()=>{throw new Error('pipe closed');};await assert.rejects(view.history(new URLSearchParams()),/pipe closed/);
});

test('live presentation does not echo Web logger query lifecycle back into its own feed',()=>{
 let accept;const observer=new KernelObservation({onLog(fn){accept=fn;}});
 const writes=[];const res=Object.assign(new EventEmitter(),{writeHead(){},write(text){writes.push(text);return true;},end(){},destroy(){}});
 observer.channel.connect({},res);
 const before=writes.length;
 accept({message:'message_status',causal:{event:'message_status',source_domain:'web',target:'kernel.logger'}});
 assert.equal(writes.length,before);
 accept({message:'actual business lifecycle',causal:{event:'message_status',source_domain:'cluster',target:'kernel.storage'}});
 assert.equal(writes.length,before+1);
 accept({message:'ordinary logger warning',causal:{event:'log',source_domain:'web',target:'kernel.logger'}});
 assert.equal(writes.length,before+2);
 observer.close();
});
