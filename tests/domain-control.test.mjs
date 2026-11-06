import test from 'node:test';
import assert from 'node:assert/strict';
import {domainOperation} from '../src/domain-control.mjs';

// 域状态一律以内核为准：\/api\/assembly 已不再提供 ready 字段。
test('domain actions follow observed service state, not command success',()=>{
  assert.equal(domainOperation({status:'active',process:{is_stopped:false}}).action,'stop');
  assert.equal(domainOperation({status:'stopped'}).action,'start');
  assert.equal(domainOperation({status:'active',process:{is_stopped:true}}).action,'start');
  assert.equal(domainOperation({status:'faulted'}).action,'restart');
  assert.equal(domainOperation({status:'spawning'}).label,'\u542f\u52a8\u4e2d');
  assert.equal(domainOperation({status:'active'}).label,'\u8fd0\u884c\u4e2d');
});
