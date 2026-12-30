import test from "node:test";
import assert from "node:assert/strict";
import {HttpOperations} from "../http-operations.mjs";
test("HTTP timeout retains one native operation and returns only its actual terminal receipt",async()=>{
  let started=0,finish;const result=new Promise(resolve=>finish=resolve);
  const domain={beginRequest(){started++;return {operation_id:"7",result};}};
  const http=new HttpOperations(domain),sent=http.begin("web.ping","Ephemeral",{},{});
  assert.equal(sent.status,"accepted");assert.equal(sent.message_id,undefined);
  await assert.rejects(http.wait(sent.operation_id,.01),e=>e.status==="timeout");
  finish({status:"completed",message_id:"msg_real",data:{ok:true}});
  assert.equal((await http.wait(sent.operation_id,1)).message_id,"msg_real");assert.equal(started,1);
  assert.equal(http.forget(sent.operation_id),true);await assert.rejects(http.wait(sent.operation_id,1),e=>e.status==="not_found");
});
test("separate native client lifetimes never share browser operation tickets",()=>{
 const domain={beginRequest(){return {operation_id:"7",result:Promise.resolve({status:"completed"})};}};
 assert.notEqual(new HttpOperations(domain).begin("web.ping","Ephemeral",{},{}).operation_id,new HttpOperations(domain).begin("web.ping","Ephemeral",{},{}).operation_id);
});
