import test from 'node:test';
import assert from 'node:assert/strict';
import {domainOperation} from '../src/domain-control.mjs';
test('domain actions follow observed service state, not command success',()=>{
  assert.equal(domainOperation({status:'active',ready:true}).action,'stop');
  assert.equal(domainOperation({status:'stopped',ready:false}).action,'start');
  assert.equal(domainOperation({status:'active',ready:false,process:{is_stopped:true}}).action,'start');
  assert.equal(domainOperation({status:'faulted',ready:false}).action,'restart');
  assert.equal(domainOperation({status:'spawning',ready:null}).label,'启动中');
  assert.equal(domainOperation({status:'active',ready:false}).label,'启动失败');
});
