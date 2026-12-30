import React,{useState} from 'react';
import {Button,Input,Textarea,Select,Badge} from './library';

async function post(path,payload){
  const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const value=await response.json();
  if(!response.ok){const error=new Error(value.error||`HTTP ${response.status}`);Object.assign(error,value);throw error;}
  return value;
}
function object(text,name){const value=JSON.parse(text);if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(`${name} 必须是 JSON 对象`);return value;}

export default function HandlerCaller({target}){
  const [data,setData]=useState('{}'),[params,setParams]=useState('{}'),[type,setType]=useState('Durable'),[timeout,setTimeout]=useState(30);
  const [busy,setBusy]=useState(false),[call,setCall]=useState(null),[error,setError]=useState('');
  async function wait(sent){
    setCall({...sent,status:'waiting'});
    let retain=false;
    try{
      const result=await post('/api/handler-result',{operation_id:sent.operation_id,timeout:Number(timeout)});
      setCall({...sent,status:result.receipt.status,message_id:result.receipt.message_id,receipt:result.receipt});
    }catch(e){retain=e.status==='timeout';setCall({...sent,status:e.status||'error',message_id:e.message_id??null,error:e.message,data:e.data??null});setError(e.message);}
    finally{if(!retain){try{await post('/api/handler-forget',{operation_id:sent.operation_id});}catch(e){setError(`结果已返回，但释放等待失败：${e.message}`);}}}
  }
  async function invoke(){
    setError('');setBusy(true);
    try{
      const payload={target,message_type:type,params:object(params,'params'),data:object(data,'data')};
      if(!Number.isFinite(Number(timeout))||Number(timeout)<=0||Number(timeout)>86400)throw new Error('等待时间须大于 0 且不超过 86400 秒');
      if(call?.status==='timeout')await post('/api/handler-forget',{operation_id:call.operation_id});
      const sent=await post('/api/handler-call',payload);setCall(sent);await wait(sent);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function resume(){setBusy(true);setError('');try{await wait(call);}finally{setBusy(false);}}
  async function forget(){setBusy(true);try{await post('/api/handler-forget',{operation_id:call.operation_id});setCall({...call,status:'forgotten'});setError('');}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <section className="handler-caller" aria-label="调用处理器"><h3>调用处理器</h3><p className="caller-note">真实发送到内核 · 来源域 web</p><label>目标地址<Input aria-label="调用目标地址" value={target} readOnly/></label><div className="caller-options"><label>消息类型<Select aria-label="调用消息类型" value={type} disabled={busy} onChange={e=>setType(e.target.value)} options={['Durable','Volatile','Ephemeral']}/></label><label>等待时间（秒）<Input aria-label="等待时间（秒）" type="number" min="0.1" max="86400" step="0.1" value={timeout} disabled={busy} onChange={e=>setTimeout(e.target.value)}/></label></div><label>业务数据 data<Textarea aria-label="业务数据 data" value={data} disabled={busy} onChange={e=>setData(e.target.value)} rows={7} spellCheck={false}/></label><details><summary>消息参数 params</summary><Textarea aria-label="消息参数 params" value={params} disabled={busy} onChange={e=>setParams(e.target.value)} rows={4} spellCheck={false}/></details><div className="row wrap caller-actions"><Button variant="primary" onClick={invoke} disabled={busy}>{busy?'等待处理器结果…':'发送调用'}</Button>{call?.status==='timeout'&&<><Button onClick={resume} disabled={busy}>继续等待同一消息</Button><Button onClick={forget} disabled={busy}>释放结果等待</Button></>}</div>{error&&<p role="alert" className="error-text">{error}</p>}{call&&<div className="caller-result" aria-live="polite"><div className="row wrap"><strong>调用结果</strong><Badge tone={call.status==='completed'?'success':['accepted','waiting','timeout'].includes(call.status)?'warning':'danger'}>{call.status}</Badge></div><p><code>{call.target}</code></p><p>本地操作 ID：<code>{call.operation_id}</code></p><p>消息 ID：<code>{call.message_id??"等待终态回执"}</code></p>{call.status==='timeout'&&<p className="caller-note">等待超时不代表处理器已停止；继续等待不会重复发送。</p>}<pre className="handler-raw">{JSON.stringify(call.receipt||call,null,2)}</pre></div>}</section>;
}
