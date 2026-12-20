import {PublishExecutionProgress} from '../../composites/PublishExecutionProgress.jsx';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AtelierShell,
  Badge,
  Button,
  Drawer,
  EmptyState,
  Field,
  Icon,
  Input,
  LoadingState,
  Modal,
  PageHeading,
  Panel,
  PublishUploadProgress,
  PublishTaskEvidence,
  RuntimeNavigation,
  Select,
} from '../../library';
import { PublishAccountCard } from '../../composites/PublishAccountCard';
import { PublishTaskCard } from '../../composites/PublishTaskCard';
import { invokePublisherHandler } from '../../api/publishers.mjs';
import { publisherLoginState, publisherText } from '../../publishers-view.mjs';
import { getRuntimeAvailability, subscribeRuntimeAvailability, isDomainAvailable } from '../../runtime-domains.mjs';
import { retryPublishPayload } from '../../publish-retry.mjs';
import '../../styles/publishers.css';
import {publishAccountAnchor} from '../../publisher-links.mjs';

const TASK_KINDS=[
  {value:'',label:'全部任务'},
  {value:'publish',label:'发布'},
  {value:'login',label:'登录'},
  {value:'session',label:'会话'},
];
const TASK_STATUSES=[
  {value:'',label:'全部状态'},
  {value:'queued',label:'排队中'},
  {value:'running',label:'执行中'},
  {value:'succeeded',label:'已完成'},
  {value:'failed',label:'失败'},
  {value:'cancelled',label:'已取消'},
  {value:'interrupted',label:'已中断'},
  {value:'needs_human',label:'需要人工处理'},
];

function messageOf(error){
  const code=error?.code?publisherText(error.code)+': ':'';
  return code+publisherText(error?.message,String(error));
}

function localTimestamp(value){
  const seconds=Number(value);
  return Number.isFinite(seconds)&&seconds>0
    ?new Date(seconds*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
    :'—';
}

function redact(value){
  if(Array.isArray(value))return value.map(redact);
  if(value&&typeof value==='object'){
    return Object.fromEntries(Object.entries(value).map(([key,item])=>[
      key,/cookie|credential|secret|token|password|authorization/i.test(key)?'••••••':redact(item),
    ]));
  }
  return value;
}

function TaskDetails({task,onRetry,busy}){
  if(!task)return null;
  const {upload,...stepProgress}=task.progress||{};
  const hasStepProgress=Object.keys(stepProgress).length>0;
  const fields=[
    ['任务 ID',task.task_id],
    ['任务类型',task.kind],
    ['平台',task.platform],
    ['发布账号',task.account_name||task.account_key],
    ['调度任务',task.job_id],
    ['执行状态',task.status],
    ['当前阶段',task.stage],
    ['创建时间',localTimestamp(task.created_at)],
    ['开始时间',localTimestamp(task.started_at)],
    ['结束时间',localTimestamp(task.finished_at)],
    ['最后更新',localTimestamp(task.updated_at)],
  ].filter(([,value])=>value!=null&&value!=='');
  return <div className="publish-task-detail">
    <dl className="publish-task-detail-grid">{fields.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}</dl>
    {task.message&&<section><h3>执行说明</h3><p>{publisherText(task.message)}</p></section>}
    {task.kind==='publish'&&<PublishExecutionProgress progress={task.progress} detailed/>}
    {hasStepProgress&&<section><h3>步骤进度</h3><pre>{JSON.stringify(stepProgress,null,2)}</pre></section>}
    {upload&&<section><h3>平台上传观测</h3><PublishUploadProgress upload={upload} detailed waitingForUpload={task.progress?.waiting_for_upload===true}/> </section>}
    <PublishTaskEvidence key={task.task_id} task={task} onRetry={onRetry} busy={busy} onLoad={taskId=>invokePublisherHandler('task_evidence',{task_id:taskId})}/>
    {task.result!=null&&<section><h3>执行结果</h3><pre>{JSON.stringify(redact(task.result),null,2)}</pre></section>}
    {task.session_open!=null&&<p className="publish-session-state">{task.session_open?'本机会话窗口仍打开':'本机会话窗口已关闭'}</p>}
  </div>;
}

export default function PublishersPage(){
  const runtimeAvailability=useSyncExternalStore(
    subscribeRuntimeAvailability,
    getRuntimeAvailability,
    getRuntimeAvailability,
  );
  const publishersAvailable=isDomainAvailable('publishers');
  const [linkedAccountKey]=useState(()=>typeof window==='undefined'?'':new URLSearchParams(window.location.search).get('account_key')||'');
  const linkedAccountScrolled=useRef(false);
  const [accounts,setAccounts]=useState([]);
  const [tasks,setTasks]=useState([]);
  const [accountsLoading,setAccountsLoading]=useState(true);
  const [tasksLoading,setTasksLoading]=useState(true);
  const [accountsRefreshing,setAccountsRefreshing]=useState(false);
  const [tasksRefreshing,setTasksRefreshing]=useState(false);
  const [accountsError,setAccountsError]=useState('');
  const [tasksError,setTasksError]=useState('');
  const [notice,setNotice]=useState('');
  const [actionErrors,setActionErrors]=useState({});
  const [busyAccount,setBusyAccount]=useState('');
  const [busyTask,setBusyTask]=useState('');
  const retryInFlight=useRef(false);
  const [retryError,setRetryError]=useState('');
  const [retryConfirm,setRetryConfirm]=useState(null);
  const [platforms,setPlatforms]=useState([]);
  const [platformsLoading,setPlatformsLoading]=useState(false);
  const [platformsError,setPlatformsError]=useState('');
  const [registerOpen,setRegisterOpen]=useState(false);
  const [registerBusy,setRegisterBusy]=useState(false);
  const [registerError,setRegisterError]=useState('');
  const [addAccountTaskError,setAddAccountTaskError]=useState('');
  const [draft,setDraft]=useState({platform:''});
  const [addAccountTask,setAddAccountTask]=useState(null);
  const [deleteTarget,setDeleteTarget]=useState(null);
  const [deleteBusy,setDeleteBusy]=useState(false);
  const [cancelTarget,setCancelTarget]=useState(null);
  const [cancelBusy,setCancelBusy]=useState(false);
  const [selectedTask,setSelectedTask]=useState(null);
  const [kindFilter,setKindFilter]=useState('');
  const [statusFilter,setStatusFilter]=useState('');
  const [query,setQuery]=useState('');
  const accountRequest=useRef(false);
  const taskRequest=useRef(false);
  const taskRefreshPending=useRef(false);
  const accountHasSnapshot=useRef(false);
  const taskHasSnapshot=useRef(false);
  const addTaskRequest=useRef('');
  const handledAddAccountTask=useRef('');

  const loginPlatforms=platforms.filter(item=>item.capabilities?.login);
  const addAccountTaskId=addAccountTask?.task_id||addAccountTask?.id||'';
  const liveAddAccountTask=addAccountTaskId
    ?tasks.find(task=>task.task_id===addAccountTaskId)||addAccountTask
    :addAccountTask;

  const refreshAccounts=useCallback(async({quiet=false}={})=>{
    if(accountRequest.current)return;
    accountRequest.current=true;
    if(!quiet){
      setAccountsRefreshing(true);
      if(!accountHasSnapshot.current)setAccountsLoading(true);
    }
    try{
      const value=await invokePublisherHandler('accounts',{});
      if(!Array.isArray(value))throw new Error('publishers.accounts 未返回账号列表。');
      setAccounts(value);
      accountHasSnapshot.current=true;
      setAccountsError('');
    }catch(error){
      setAccountsError(messageOf(error));
    }finally{
      accountRequest.current=false;
      setAccountsLoading(false);
      setAccountsRefreshing(false);
    }
  },[]);

  const refreshTasks=useCallback(async({quiet=false}={})=>{
    taskRefreshPending.current=true;
    if(taskRequest.current)return;
    taskRequest.current=true;
    if(!quiet){
      setTasksRefreshing(true);
      if(!taskHasSnapshot.current)setTasksLoading(true);
    }
    try{
      do{
        taskRefreshPending.current=false;
        const value=await invokePublisherHandler('tasks',{limit:200});
        if(!Array.isArray(value))throw new Error('publishers.tasks 未返回任务列表。');
        setTasks(value);
        taskHasSnapshot.current=true;
        setTasksError('');
      }while(taskRefreshPending.current);
    }catch(error){
      setTasksError(messageOf(error));
    }finally{
      taskRequest.current=false;
      setTasksLoading(false);
      setTasksRefreshing(false);
    }
  },[]);

  const refreshAddAccountTask=useCallback(async taskId=>{
    if(!taskId||addTaskRequest.current===taskId)return;
    addTaskRequest.current=taskId;
    try{
      const value=await invokePublisherHandler('tasks',{task_id:taskId});
      if(!Array.isArray(value))throw new Error('publishers.tasks(task_id) 未返回任务列表。');
      const task=value.find(item=>item.task_id===taskId);
      if(!task)throw new Error('发布域暂未返回该登录任务。');
      setAddAccountTask(task);
      setTasks(current=>{
        const next=current.filter(item=>item.task_id!==taskId);
        next.unshift(task);
        return next.slice(0,200);
      });
      setAddAccountTaskError('');
    }catch(error){
      setAddAccountTaskError(messageOf(error));
    }finally{
      addTaskRequest.current='';
    }
  },[]);

  useEffect(()=>{
    if(!linkedAccountKey||linkedAccountScrolled.current||!accounts.some(account=>account.key===linkedAccountKey))return;
    const frame=requestAnimationFrame(()=>{
      const element=document.getElementById(publishAccountAnchor(linkedAccountKey));
      if(element){element.scrollIntoView({block:'center'});element.focus({preventScroll:true});linkedAccountScrolled.current=true;}
    });
    return()=>cancelAnimationFrame(frame);
  },[accounts,linkedAccountKey]);

  const refreshAll=useCallback(async()=>{
    await Promise.all([refreshAccounts(),refreshTasks()]);
  },[refreshAccounts,refreshTasks]);

  useEffect(()=>{
    if(!publishersAvailable){
      setAccountsLoading(false);
      setTasksLoading(false);
      return undefined;
    }

    const onVisible=()=>{
      if(document.visibilityState==='visible'){
        refreshAccounts({quiet:true});
        refreshTasks({quiet:true});
      }
    };
    const events=new EventSource('/api/events?topics=business');
    const onOpen=()=>refreshAll();
    events.addEventListener('open',onOpen);
    const onBusiness=event=>{
      try{
        const value=JSON.parse(event.data);
        if(value?.event==='publishers.account.changed')refreshAccounts({quiet:true});
        if(value?.event==='publishers.task.changed')refreshTasks({quiet:true});
      }catch{}
    };
    events.addEventListener('business',onBusiness);
    document.addEventListener('visibilitychange',onVisible);
    window.addEventListener('focus',onVisible);
    return()=>{
      events.removeEventListener('open',onOpen);
      events.removeEventListener('business',onBusiness);
      events.close();
      document.removeEventListener('visibilitychange',onVisible);
      window.removeEventListener('focus',onVisible);
    };
  },[publishersAvailable,refreshAccounts,refreshAll,refreshTasks]);

  useEffect(()=>{
    if(!publishersAvailable||!addAccountTaskId||!['queued','running'].includes(addAccountTask?.status))return undefined;
    refreshAddAccountTask(addAccountTaskId);

  },[publishersAvailable,addAccountTaskId,addAccountTask?.status,refreshAddAccountTask]);

  const openRegistration=useCallback(async()=>{
    setRegisterOpen(true);
    setRegisterError('');
    setPlatformsError('');
    setAddAccountTask(null);
    setAddAccountTaskError('');
    handledAddAccountTask.current='';
    setDraft({platform:''});
    setPlatformsLoading(true);
    try{
      const value=await invokePublisherHandler('platforms',{});
      if(!Array.isArray(value))throw new Error('publishers.platforms 未返回平台列表。');
      setPlatforms(value);
      setDraft(current=>({
        ...current,
        platform:current.platform&&value.some(item=>item.id===current.platform&&item.capabilities?.login)
          ?current.platform
          :value.find(item=>item.capabilities?.login)?.id||'',
      }));
    }catch(error){
      setPlatformsError(messageOf(error));
    }finally{
      setPlatformsLoading(false);
    }
  },[]);

  const startAccountLogin=useCallback(async event=>{
    event.preventDefault();
    if(!draft.platform)return;
    setRegisterBusy(true);
    setRegisterError('');
    try{
      const result=await invokePublisherHandler('login',{platform:draft.platform},'Durable');
      const task=result?.task||result;
      const taskId=task?.task_id||task?.id||result?.task_id;
      if(!taskId)throw new Error('publishers.login 已返回，但没有可跟踪的登录任务 ID。');
      const trackedTask={...task,task_id:taskId};
      setAddAccountTask(trackedTask);
      setAddAccountTaskError('');
      setNotice('扫码登录任务已启动；请在发布域所在主机完成浏览器操作。');
      await refreshTasks({quiet:true});
    }catch(error){
      setRegisterError(messageOf(error));
    }finally{
      setRegisterBusy(false);
    }
  },[draft,refreshTasks]);

  useEffect(()=>{
    if(!publishersAvailable||!liveAddAccountTask||!addAccountTaskId||liveAddAccountTask.status!=='succeeded'||handledAddAccountTask.current===addAccountTaskId)return;
    handledAddAccountTask.current=addAccountTaskId;
    const account=liveAddAccountTask.result?.account;
    const accountName=publisherText(account?.name||account?.account_name||account?.account_id,'');
    const suffix=accountName?'「'+accountName+'」':'';
    setNotice(liveAddAccountTask.result?.created===false
      ?'登录完成，已更新现有账号'+suffix+'的会话。'
      :liveAddAccountTask.result?.created===true
        ?'登录完成，发布域已登记新账号'+suffix+'。'
        :'登录任务已完成，正在同步账号列表。');
    refreshAccounts({quiet:true});
  },[publishersAvailable,liveAddAccountTask,addAccountTaskId,refreshAccounts]);

  const runAccountAction=useCallback(async(account,handler,data,successMessage)=>{
    const key=account.key;
    setBusyAccount(key);
    setActionErrors(current=>({...current,[key]:''}));
    setNotice('');
    try{
      const result=await invokePublisherHandler(handler,data,'Durable');
      if(result?.accepted===false)throw new Error(result.message||'发布域未受理此操作。');
      if(handler==='login'||handler==='session'){
        const taskId=result?.task_id?'（任务 '+result.task_id+'）':'';
        setNotice(successMessage+taskId+'；请在发布域所在主机完成浏览器操作。');
        await Promise.all([refreshAccounts({quiet:true}),refreshTasks({quiet:true})]);
      }else{
        setNotice(successMessage);
        await refreshAccounts({quiet:true});
      }
    }catch(error){
      setActionErrors(current=>({...current,[key]:messageOf(error)}));
    }finally{
      setBusyAccount('');
    }
  },[refreshAccounts,refreshTasks]);

  const deleteAccount=useCallback(async()=>{
    if(!deleteTarget)return;
    const account=deleteTarget;
    setDeleteBusy(true);
    setBusyAccount(account.key);
    setActionErrors(current=>({...current,[account.key]:''}));
    try{
      const result=await invokePublisherHandler('account_delete',{account_key:account.key},'Durable');
      if(result?.accepted===false)throw new Error(result.message||'发布域未受理删除请求。');
      setDeleteTarget(null);
      setNotice('删除请求已受理；账号从列表消失后才算删除完成。');
      await refreshAccounts({quiet:true});
    }catch(error){
      setActionErrors(current=>({...current,[account.key]:messageOf(error)}));
    }finally{
      setDeleteBusy(false);
      setBusyAccount('');
    }
  },[deleteTarget,refreshAccounts]);

  const cancelPublish=useCallback(async()=>{
    if(!cancelTarget?.task_id)return;
    const task=cancelTarget;
    setCancelBusy(true);
    setBusyTask(task.task_id);
    setNotice('');
    try{
      const result=await invokePublisherHandler('publish_cancel',{task_id:task.task_id},'Durable');
      if(result?.accepted===false)throw new Error(result.message||'发布域未受理取消请求。');
      setCancelTarget(null);
      setNotice('取消请求已受理；平台可能已经提交，最终状态仍可能是已完成。');
      await refreshTasks({quiet:true});
    }catch(error){
      setTasksError(messageOf(error));
    }finally{
      setCancelBusy(false);
      setBusyTask('');
    }
  },[cancelTarget,refreshTasks]);

  const executeRetryPublish=useCallback(async (task,confirmUnverified)=>{
    if(retryInFlight.current)return;
    retryInFlight.current=true;
    setBusyTask(task.task_id);
    setRetryError('');
    try{
      const next=await invokePublisherHandler('publish_retry',retryPublishPayload(task.task_id,confirmUnverified),'Durable');
      if(!next?.task_id||next.kind!=='publish')throw new Error('重试接口未返回有效发布任务。');
      setTasks(current=>[next,...current.filter(item=>item.task_id!==next.task_id)]);
      setSelectedTask(next);
      setNotice('已受理重试，正在跟踪新的发布任务。原任务及截图保留。');
      await refreshTasks({quiet:true});
    }catch(error){setRetryError(messageOf(error));}
    finally{retryInFlight.current=false;setBusyTask('');}
  },[refreshTasks]);

  const retryPublish=useCallback(task=>{
    if(retryInFlight.current)return;
    setRetryError('');
    setRetryConfirm(task);
  },[]);

  const confirmRetryPublish=useCallback(()=>{
    const task=retryConfirm;
    if(!task||retryInFlight.current)return;
    setRetryConfirm(null);
    void executeRetryPublish(task,task.retry?.allowed!==true);
  },[retryConfirm,executeRetryPublish]);

  const accountCounts=useMemo(()=>({
    total:accounts.length,
    loggedIn:accounts.filter(account=>publisherLoginState(account)==='valid').length,
    needsAttention:accounts.filter(account=>account.lifecycle_state==='delete_failed'||account.check_state==='failed'||publisherLoginState(account)==='invalid').length,
  }),[accounts]);

  const visibleTasks=useMemo(()=>{
    const needle=query.trim().toLocaleLowerCase();
    return tasks.filter(task=>{
      if(kindFilter&&task.kind!==kindFilter)return false;
      if(statusFilter&&task.status!==statusFilter)return false;
      if(!needle)return true;
      return [task.task_id,task.job_id,task.title,task.platform,task.account_name,task.account_key,task.message]
        .some(value=>String(value||'').toLocaleLowerCase().includes(needle));
    });
  },[tasks,kindFilter,statusFilter,query]);
  const selectedTaskView=selectedTask
    ?tasks.find(task=>task.task_id===selectedTask.task_id)||selectedTask
    :null;

  return <AtelierShell workspace="工作空间" navigation={<RuntimeNavigation active="publishers"/>} activePage="publishers">
    <div className="publishers-page">
    {!publishersAvailable
      ?<>
        <PageHeading title="发布管理" description="发布域当前未上线，此页面会在发布域恢复后自动显示。"/>
        <Panel className="publishers-list-state">
          <EmptyState title="发布域当前未上线">发布管理入口已隐藏；域恢复后页面会自动恢复。</EmptyState>
        </Panel>
      </>
      :<>
    <PageHeading
      title="发布管理"
      description="管理发布账号，跟踪登录与发布执行结果。"
      actions={<div className="publishers-page-actions">
        <Button variant="primary" icon="plus" onClick={openRegistration}>添加账号</Button>
        <Button icon="sliders" disabled={accountsRefreshing||tasksRefreshing} onClick={refreshAll}>{accountsRefreshing||tasksRefreshing?'读取中…':'刷新'}</Button>
      </div>}
    />

    {notice&&<div className="publishers-notice" role="status">{notice}<Button variant="plain" aria-label="关闭提示" onClick={()=>setNotice('')}><Icon name="close" size={15}/></Button></div>}

    <section className="publishers-section" aria-labelledby="publishers-accounts-title">
      <div className="publishers-overview">
        <div className="publishers-overview-heading"><h2 id="publishers-accounts-title">发布账号</h2></div>
        <div className="publishers-overview-metric"><span>已登记</span><strong>{accountHasSnapshot.current?accountCounts.total:'—'}</strong></div>
        <div className="publishers-overview-metric"><span>已登录</span><strong>{accountHasSnapshot.current?accountCounts.loggedIn:'—'}</strong></div>
        <div className="publishers-overview-metric"><span>需要处理</span><strong>{accountHasSnapshot.current?accountCounts.needsAttention:'—'}</strong></div>
      </div>
      {accountsError&&<div className="publishers-alert" role="alert">账号读取失败：{accountsError}</div>}
      {linkedAccountKey&&accountHasSnapshot.current&&!accountsLoading&&!accounts.some(account=>account.key===linkedAccountKey)&&<div className="publishers-alert" role="status">指定的发布账号当前不存在或已移除。</div>}
      {accountsLoading&&!accountHasSnapshot.current
        ?<Panel className="publishers-list-state"><LoadingState/></Panel>
        :accounts.length
          ?<div className="publishers-account-list">{accounts.map(account=><PublishAccountCard
            key={account.key}
            account={account}
            highlighted={account.key===linkedAccountKey}
            busy={busyAccount===account.key}
            error={actionErrors[account.key]}
            onCheck={value=>runAccountAction(value,'check',{account_key:value.key},'账号检查已受理。')}
            onLogin={value=>runAccountAction(value,'login',{account_key:value.key},'登录任务已受理')}
            onSession={value=>runAccountAction(value,'session',{account_key:value.key},'会话窗口请求已受理')}
            onDelete={setDeleteTarget}
          />)}</div>
          :accountsError?<Panel className="publishers-list-state"><p>读取失败时不显示空账号列表。</p></Panel>
            :<Panel className="publishers-empty"><EmptyState title="还没有发布账号">扫码登录后，发布域会识别并登记账号；之后可以在这里检查登录状态和会话。</EmptyState></Panel>}
    </section>

    <section className="publishers-section publishers-tasks-section" aria-labelledby="publishers-tasks-title">
      <Panel className="publishers-task-toolbar">
        <div className="publishers-task-toolbar-heading">
          <h2 id="publishers-tasks-title">发布活动</h2>
          <Badge>{taskHasSnapshot.current?tasks.length+' 条记录':'任务记录'}</Badge>
        </div>
        <Field label="任务类型"><Select value={kindFilter} options={TASK_KINDS} onChange={event=>setKindFilter(event.target.value)}/></Field>
        <Field label="执行状态"><Select value={statusFilter} options={TASK_STATUSES} onChange={event=>setStatusFilter(event.target.value)}/></Field>
        <Field className="publishers-task-search" label="搜索记录"><Input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="任务 ID、账号或执行说明"/></Field>
      </Panel>
      {retryError&&<div className="publishers-alert" role="alert">重试失败：{retryError}</div>}
      {tasksError&&<div className="publishers-alert" role="alert">任务读取失败：{tasksError}</div>}
      {tasksLoading&&!taskHasSnapshot.current
        ?<Panel className="publishers-list-state"><LoadingState/></Panel>
        :visibleTasks.length
          ?<div className="publishers-task-list">{visibleTasks.map(task=><PublishTaskCard
            key={task.task_id||task.id}
            task={task}
            busy={busyTask===(task.task_id||task.id)}
            onOpen={setSelectedTask}
            onRetry={retryPublish}
            onCancel={task.kind==='publish'&&['queued','running'].includes(task.status)?setCancelTarget:undefined}
          />)}</div>
          :tasksError?<Panel className="publishers-list-state"><p>读取失败时不显示空任务历史。</p></Panel>
            :<Panel className="publishers-empty"><EmptyState title={tasks.length?'没有匹配的任务':'还没有发布活动'}>{tasks.length?'调整搜索内容或筛选条件。':'创建任务后，发布执行记录会显示在这里。'}</EmptyState></Panel>}
      {taskHasSnapshot.current&&<p className="publishers-task-footnote">最近读取 {tasks.length} 条记录，状态每 5 秒同步。</p>}
    </section>

    <Modal open={registerOpen} onClose={()=>{if(!registerBusy)setRegisterOpen(false);}} title="添加发布账号" footer={<>
      <Button disabled={registerBusy} onClick={()=>setRegisterOpen(false)}>{liveAddAccountTask?'关闭':'取消'}</Button>
      {!liveAddAccountTask&&<Button variant="primary" disabled={registerBusy||platformsLoading||!draft.platform||!loginPlatforms.length} onClick={startAccountLogin}>{registerBusy?'正在启动…':'开始扫码添加'}</Button>}
    </>}>
      {platformsLoading&&<p className="publishers-modal-state">正在读取发布平台…</p>}
      {platformsError&&<div className="publishers-alert" role="alert">平台列表读取失败：{platformsError}</div>}
      {registerError&&<div className="publishers-alert" role="alert">启动登录失败：{registerError}</div>}
      {!platformsLoading&&!platformsError&&!loginPlatforms.length&&<p className="publishers-modal-state">发布域暂未报告支持登录的平台。</p>}
      {!liveAddAccountTask&&!platformsLoading&&!platformsError&&loginPlatforms.length>0&&<form className="publishers-register-form" onSubmit={startAccountLogin}>
        <Field label="发布平台">
          <Select value={draft.platform} options={loginPlatforms.map(item=>({value:item.id,label:item.display_name||item.id}))} onChange={event=>setDraft({platform:event.target.value})}/>
        </Field>
        <p className="publishers-modal-state">启动后会打开发布域所在主机的浏览器。扫码完成后，发布域会识别账号信息并自动登记，无需手填账号 ID。</p>
      </form>}
      {liveAddAccountTask&&<div className="publishers-add-task-state">
        <PublishTaskCard task={liveAddAccountTask} onOpen={setSelectedTask}/>
        {liveAddAccountTask.status==='succeeded'
          ?<p role="status">{liveAddAccountTask.result?.created===false?'登录完成，现有账号已更新。':liveAddAccountTask.result?.created===true?'登录完成，新账号已登记。':'登录任务已完成，账号列表正在同步。'}</p>
          :liveAddAccountTask.status==='needs_human'
            ?<p role="status">请按任务提示完成必要的人工步骤；系统不会自动重试。</p>
            :<p role="status">任务状态会自动更新。你可以关闭此窗口，稍后在发布活动中查看。</p>}
      </div>}
    </Modal>

    <Modal open={!!deleteTarget} onClose={()=>{if(!deleteBusy)setDeleteTarget(null);}} title="删除发布账号" footer={<>
      <Button disabled={deleteBusy} onClick={()=>setDeleteTarget(null)}>取消</Button>
      <Button variant="danger" disabled={deleteBusy} onClick={deleteAccount}>{deleteBusy?'正在提交…':'确认删除'}</Button>
    </>}>
      <p>确定删除「{publisherText(deleteTarget?.name||deleteTarget?.account_id,'该账号')}」？请求受理后，账号卡片会保留到发布域确认删除完成。</p>
    </Modal>

    <Modal drawer open={!!selectedTaskView} onClose={()=>setSelectedTask(null)} title="发布任务详情">
      {retryError&&<p className="publish-upload-error" role="alert">重试失败：{retryError}</p>}
      <TaskDetails task={selectedTaskView} onRetry={retryPublish} busy={!!busyTask}/>
    </Modal>

    <Modal open={!!cancelTarget} onClose={()=>{if(!cancelBusy)setCancelTarget(null);}} title="取消发布任务" footer={<>
      <Button disabled={cancelBusy} onClick={()=>setCancelTarget(null)}>返回</Button>
      <Button variant="danger" disabled={cancelBusy} onClick={cancelPublish}>{cancelBusy?'正在提交…':'确认取消'}</Button>
    </>}>
      <p>将向发布域发送取消请求。若平台已经提交，任务最终状态仍可能是已完成。</p>
      {cancelTarget&&<p className="publish-cancel-task">{publisherText(cancelTarget.title||cancelTarget.task_id)}</p>}
    </Modal>

    <Modal open={!!retryConfirm} onClose={()=>{if(!retryInFlight.current)setRetryConfirm(null);}} title="确认重试发布" footer={<>
      <Button disabled={!!busyTask} onClick={()=>setRetryConfirm(null)}>取消</Button>
      <Button variant="primary" disabled={!!busyTask} onClick={confirmRetryPublish}>确认重试</Button>
    </>}>
      {retryConfirm&&<>
        <p>将为「{publisherText(retryConfirm.title||retryConfirm.task_id)}」创建一个新的重试任务，原任务及截图保留。</p>
        {retryConfirm.retry?.allowed===true
          ?<p>发布域判定上次尚未进入正式提交，可安全重试。</p>
          :<>
            <p className="publish-retry-warning" role="alert">发布域无法确认上次是否已提交：{retryConfirm.retry?.reason||'SUBMISSION_STATE_UNVERIFIED'}</p>
            <p>继续重试可能造成重复投稿或重复发布；请确认后再继续。</p>
          </>}
      </>}
    </Modal>
      </>}
    </div>
  </AtelierShell>;
}
