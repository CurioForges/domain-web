import React,{useCallback,useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {
  AtelierShell,
  Badge,
  Button,
  ConfirmDialog,
  Field,
  Input,
  Modal,
  PageHeading,
  Panel,
  RuntimeNavigation,
  Select,
  Textarea,
  Toast,
} from '../../library';
import {TermReviewPanel} from '../../composites/TermReviewPanel';
import {invokeHandler} from '../../api/handler-call.mjs';
import {getRuntimeAvailability,subscribeRuntimeAvailability} from '../../runtime-domains.mjs';
import '../../styles/terms.css';

const HANDLERS={
  add:'pipelines.video_term_add',
  edit:'pipelines.video_term_edit',
  remove:'pipelines.video_term_remove',
  clear:'pipelines.video_term_clear',
};

async function requestJson(url){
  const response=await fetch(url);
  const value=await response.json();
  if(!response.ok)throw new Error(value.error||`HTTP ${response.status}`);
  return value;
}

function lines(value){
  return String(value||'').split(/\r?\n/).map(item=>item.trim()).filter(Boolean);
}

function editorDraft(entry){
  const term=entry?.data||entry||{};
  return {
    term:String(term.term||''),
    translation:String(term.translation||''),
    domains:(term.domains||[]).join('\n'),
    aliases:(term.aliases||[]).join('\n'),
    gloss:String(term.gloss||''),
    status:term.status==='pending'?'pending':'active',
  };
}

function TermEditorModal({entry,busy,onClose,onSave}){
  const [draft,setDraft]=useState(()=>editorDraft(entry));
  const [error,setError]=useState('');
  const editing=Boolean(entry?.id||entry?.record_id);
  const set=(key,value)=>setDraft(current=>({...current,[key]:value}));
  const submit=async event=>{
    event.preventDefault();
    setError('');
    const term=draft.term.trim();
    const translation=draft.translation.trim();
    if(!term||!translation){setError('源词和译名不能为空。');return;}
    const data={term,translation,domains:lines(draft.domains),aliases:lines(draft.aliases),gloss:draft.gloss.trim()};
    if(editing)data.status=draft.status;
    try{await onSave(data);}catch(reason){setError(reason.message||String(reason));}
  };

  return <Modal open onClose={onClose} title={editing?'编辑名词对照':'新增名词对照'} footer={<><Button disabled={busy} onClick={onClose}>取消</Button><Button variant="primary" disabled={busy} onClick={()=>document.getElementById('term-editor-form')?.requestSubmit()}>{busy?'保存中…':'保存词条'}</Button></>}>
    <form id="term-editor-form" className="terms-editor-form" onSubmit={submit} aria-busy={busy}>
      {error&&<p className="terms-form-error" role="alert">{error}</p>}
      <div className="terms-editor-pair">
        <Field label="源词" help={editing?'源词保持不变。':'新增后词条立即生效。'}><Input autoFocus={!editing} value={draft.term} readOnly={editing} onChange={event=>set('term',event.target.value)} placeholder="例如：large language model" /></Field>
        <Field label="译名"><Input autoFocus={editing} value={draft.translation} onChange={event=>set('translation',event.target.value)} placeholder="输入规范译名" /></Field>
      </div>
      <div className="terms-editor-pair">
        <Field label="领域" help="每行一个领域 slug；留空表示通用词。"><Textarea rows={3} value={draft.domains} onChange={event=>set('domains',event.target.value)} placeholder={'architecture\nengineering'} /></Field>
        <Field label="别名" help="每行一个别名或常见识别写法。"><Textarea rows={3} value={draft.aliases} onChange={event=>set('aliases',event.target.value)} placeholder={'常见拼写\n缩写'} /></Field>
      </div>
      <Field label="说明" help="提供简短语境，帮助翻译理解词义。"><Textarea rows={3} value={draft.gloss} onChange={event=>set('gloss',event.target.value)} placeholder="可选" /></Field>
      {editing&&<Field label="生效状态"><Select value={draft.status} options={[{value:'active',label:'已生效'},{value:'pending',label:'候选词'}]} onChange={event=>set('status',event.target.value)} /></Field>}
    </form>
  </Modal>;
}

export default function TermsPage(){
  const runtimeAvailability=useSyncExternalStore(subscribeRuntimeAvailability,getRuntimeAvailability,getRuntimeAvailability);
  const pipelinesAvailable=!runtimeAvailability.inactiveDomains.includes('pipelines');
  const [terms,setTerms]=useState([]);
  const [handlers,setHandlers]=useState([]);
  const [loading,setLoading]=useState(true);
  const [refreshing,setRefreshing]=useState(false);
  const [busy,setBusy]=useState(false);
  const [dataError,setDataError]=useState('');
  const [actionError,setActionError]=useState('');
  const [handlerError,setHandlerError]=useState('');
  const [notice,setNotice]=useState('');
  const [editor,setEditor]=useState(null);
  const [confirmation,setConfirmation]=useState(null);
  const requestInFlight=useRef(false);
  const previousPipelineAvailability=useRef(pipelinesAvailable);

  const refresh=useCallback(async()=>{
    if(requestInFlight.current)return;
    requestInFlight.current=true;
    setRefreshing(true);
    try{
      const value=await requestJson('/api/terms');
      setTerms(Array.isArray(value.terms)?value.terms:[]);
      setHandlers(Array.isArray(value.handlers)?value.handlers:[]);
      setHandlerError(value.handler_error||'');
      setDataError('');
    }catch(reason){setDataError(reason.message||String(reason));}
    finally{requestInFlight.current=false;setLoading(false);setRefreshing(false);}
  },[]);

  useEffect(()=>{refresh();},[refresh]);
  useEffect(()=>{
    if(!previousPipelineAvailability.current&&pipelinesAvailable)refresh();
    previousPipelineAvailability.current=pipelinesAvailable;
  },[pipelinesAvailable,refresh]);

  const has=handler=>handlers.includes(handler);
  const missingHandlers=Object.values(HANDLERS).filter(handler=>!has(handler));
  const missingHandlerMessage=loading?'':!pipelinesAvailable?'管线域未就绪，当前仅显示已读取的词条。':handlerError?'正在读取可用的词条维护处理器。':missingHandlers.length?`部分维护操作不可用：${missingHandlers.map(handler=>handler.split('.').at(-1)).join('、')}。` :'';

  const runHandler=async(target,data)=>invokeHandler(target,data,'Durable');
  const saveEntry=async payload=>{
    if(!pipelinesAvailable)throw new Error('管线域当前不可用。');
    setBusy(true);setActionError('');
    try{
      let result;
      if(editor?.id||editor?.record_id){
        const rowId=editor.id||editor.record_id;
        result=await runHandler(HANDLERS.edit,{row_id:rowId,values:{translation:payload.translation,domains:payload.domains,aliases:payload.aliases,gloss:payload.gloss,status:payload.status}});
        setNotice('词条已更新');
      }else{
        result=await runHandler(HANDLERS.add,payload);
        setNotice(result?.changed===false?'词条内容没有变化':'名词对照已新增');
      }
      setEditor(null);
      await refresh();
    }finally{setBusy(false);}
  };

  const setStatus=async(row,status)=>{
    if(!has(HANDLERS.edit))return;
    setBusy(true);setActionError('');
    try{await runHandler(HANDLERS.edit,{row_id:row.id,values:{status}});setNotice(status==='active'?'词条已设为生效':'词条已移为候选');await refresh();}
    catch(reason){setActionError(reason.message||String(reason));}
    finally{setBusy(false);}
  };

  const confirmAction=async()=>{
    if(!confirmation)return;
    const action=confirmation;
    setBusy(true);setActionError('');
    try{
      if(action.kind==='remove'){
        await runHandler(HANDLERS.remove,{row_id:action.row.id});
        setNotice('词条已删除');
      }else{
        const result=await runHandler(HANDLERS.clear,action.domain?{domain:action.domain}:{});
        setNotice(`已清理 ${result?.removed??0} 条候选词`);
      }
      await refresh();
    }catch(reason){setActionError(reason.message||String(reason));}
    finally{setBusy(false);setConfirmation(null);}
  };

  const openCreate=()=>setEditor({});
  const clearCount=terms.filter(row=>(row.data||row).status==='pending').length;

  return <AtelierShell workspace="工作空间" navigation={<RuntimeNavigation active="terms"/>} activePage="terms">
    <PageHeading title="名词对照" description="维护规范译名、别名和适用领域；相同源词与译名会合并，人工新增词条默认生效。" actions={<>
      <Button disabled={loading||refreshing||busy} onClick={refresh}>{refreshing?'读取中…':'重新读取'}</Button>
      {pipelinesAvailable&&has(HANDLERS.add)&&<Button variant="primary" disabled={busy} onClick={openCreate}>新增词条</Button>}
    </>}/>
    {actionError&&<div className="terms-alert" role="alert">名词对照操作失败：{actionError}</div>}
    {handlerError&&<p className="terms-muted" role="status">处理器注册信息读取失败：{handlerError}</p>}
    {!pipelinesAvailable&&runtimeAvailability.initialized
      ?<Panel className="terms-unavailable"><Badge tone="warning">管线域未就绪</Badge><p>管线域重新上线后，名词对照的维护操作会恢复。</p></Panel>
      :<TermReviewPanel
        title="词条库"
        terms={terms}
        loading={loading}
        busy={busy}
        error={dataError}
        readOnlyReason={missingHandlerMessage}
        defaultStatus=""
        onEdit={pipelinesAvailable&&has(HANDLERS.edit)?row=>setEditor(row):undefined}
        onSetStatus={pipelinesAvailable&&has(HANDLERS.edit)?setStatus:undefined}
        onRemove={pipelinesAvailable&&has(HANDLERS.remove)?row=>setConfirmation({kind:'remove',row}):undefined}
        onClearCandidates={pipelinesAvailable&&has(HANDLERS.clear)&&clearCount>0?()=>setConfirmation({kind:'clear'}):undefined}
      />}
    {editor&&<TermEditorModal key={editor.id||editor.record_id||'new'} entry={editor} busy={busy} onClose={()=>{if(!busy)setEditor(null);}} onSave={saveEntry}/>}
    <ConfirmDialog
      open={Boolean(confirmation)}
      onClose={()=>{if(!busy)setConfirmation(null);}}
      onConfirm={confirmAction}
      title={confirmation?.kind==='remove'?'删除名词对照':'清理候选词'}
      confirmLabel={confirmation?.kind==='remove'?'删除词条':'清理候选'}
      variant="danger"
    >
      {confirmation?.kind==='remove'
        ?<p>确定删除“{confirmation.row?.term} → {confirmation.row?.translation}”吗？此操作会移除这条词条。</p>
        :<p>将删除全部待审核候选词，共 {clearCount} 条；已生效词条会保留。</p>}
    </ConfirmDialog>
    <Toast message={notice} onClose={()=>setNotice('')}/>
  </AtelierShell>;
}
