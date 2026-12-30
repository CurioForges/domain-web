/** One-shot workshop calls use the Web domain's native ABI completion lifecycle. */
async function post(path,data){
  const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const value=await response.json();
  if(!response.ok)throw Object.assign(new Error(value.error||`HTTP ${response.status}`),value);
  return value;
}
export async function invokeHandler(target,data,messageType='Volatile'){
  const sent=await post('/api/handler-call',{target,message_type:messageType,params:{},data});
  try{return (await post('/api/handler-result',{operation_id:sent.operation_id,timeout:30})).receipt.data;}
  finally{await post('/api/handler-forget',{operation_id:sent.operation_id});}
}
