import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {KernelObservation} from '../kernel-observation.mjs';
test('native history uses SDK log/progress queries and preserves failures',async()=>{
  let callback;const calls=[];
  const domain={onLog(fn){callback=fn;},async queryLogsAsync(options){calls.push(options);return {logs:[{id:1,message:'real'}]};},async queryProgressAsync(){return {progress:[{key:'task',frac:0.5}]};}};
  const view=new KernelObservation(domain);
  const result=await view.history(new URLSearchParams('limit=100'));
  assert.deepEqual(calls,[{limit:100}]);assert.equal(result.logs[0].id,1);assert.equal(result.active_progress[0].key,'task');
  const writes=[];const res=Object.assign(new EventEmitter(),{writeHead(){},write(text){writes.push(text);return true;},end(){},destroy(){}});view.channel.connect({},res);callback({message:'pushed'});assert.match(writes[1],/pushed/);view.close();
  await assert.rejects(view.history(new URLSearchParams('limit=2001')),e=>e.httpStatus===400);
  domain.queryLogsAsync=async()=>{throw new Error('pipe closed');};await assert.rejects(view.history(new URLSearchParams()),/pipe closed/);
});
