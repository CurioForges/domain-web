import {controlDomain} from '../../domain-control.mjs';
import {AtelierShell,RuntimeNavigation} from '../../shell/AtelierShell';
import React,{useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {Icon,Button,Badge,Panel,Input,Select,Checkbox,Drawer,DetailList,Progress,DomainAssemblyPanel} from '../../library';
import {filterLogs,logKey,mergeLogs,updateProgress} from '../../log-model.mjs';
import {ProgressView} from '../../LogViews';
import {CausalLogCard} from '../../CausalLogCard';
import {buildLogCards,isOrdinaryLog} from '../../log-stream-model.mjs';
import {getRuntimeAvailability,subscribeRuntimeAvailability} from '../../runtime-domains.mjs';
const levelTone=value=>{const level=String(value||'').toUpperCase();return ['ERROR','CRITICAL'].includes(level)?'danger':['WARNING','WARN'].includes(level)?'warning':level==='INFO'?'success':'neutral'};
const date=ts=>new Date(ts*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+'.'+String(new Date(ts*1000).getUTCMilliseconds()).padStart(3,'0');
async function get(url,signal){const response=await fetch(url,{signal});const data=await response.json();if(!response.ok)throw new Error(data.error||`HTTP ${response.status}`);return data;}
export default function LogsPage(){
  const runtimeAvailability=useSyncExternalStore(subscribeRuntimeAvailability,getRuntimeAvailability,getRuntimeAvailability);
  useEffect(()=>{document.title='Atelier — 运行日志';},[]);
  const [theme,setTheme]=useState(()=>localStorage.getItem('atelier-theme')||'light');
  const [rows,setRows]=useState([]),[progress,setProgress]=useState([]),[limit,setLimit]=useState(500),[meta,setMeta]=useState(null),[connection,setConnection]=useState('connecting'),[historyError,setHistoryError]=useState(''),[streamError,setStreamError]=useState(''),[loading,setLoading]=useState(true),[updated,setUpdated]=useState(null);
  const [assembly,setAssembly]=useState(null),[assemblyError,setAssemblyError]=useState(''),[paused,setPaused]=useState(false),[pending,setPending]=useState(0),[autoScroll,setAutoScroll]=useState(true),[removed,setRemoved]=useState(0),[selected,setSelected]=useState(null);
  const [source,setSource]=useState(''),[view,setView]=useState('records');
  const [level,setLevel]=useState(''),[component,setComponent]=useState(''),[query,setQuery]=useState('');
  const records=useRef(new Map()),telemetry=useRef(new Map()),pausedRef=useRef(false),limitRef=useRef(500),filtersRef=useRef({level:'',source:'',component:'',keyword:''}),fetchState=useRef({revision:0,controller:null}),progressRevision=useRef(0),viewport=useRef(),programmaticScroll=useRef(false);
  useEffect(()=>{document.documentElement.dataset.theme=theme;localStorage.setItem('atelier-theme',theme);},[theme]);
  const merge=useCallback((incoming,origin)=>{const result=mergeLogs(records.current,incoming,origin);if(result.removed)setRemoved(old=>old+result.removed);if(!pausedRef.current)setRows(result.rows);else if(origin==='stream')setPending(old=>old+incoming.length);},[]);
  const loadHistory=useCallback(async()=>{
    fetchState.current.controller?.abort();const controller=new AbortController();const revision=++fetchState.current.revision;fetchState.current.controller=controller;setLoading(true);const progressAtStart=progressRevision.current;
    try{
      const params=new URLSearchParams({limit:String(limitRef.current)});
      if(filtersRef.current.level)params.set('level',filtersRef.current.level);
      if(filtersRef.current.source)params.set('source_domain',filtersRef.current.source);
      if(filtersRef.current.component)params.set('component',filtersRef.current.component);
      if(filtersRef.current.keyword)params.set('keyword',filtersRef.current.keyword);
      const data=await get(`/api/logs?${params}`,controller.signal);
      if(revision!==fetchState.current.revision)return;
      merge(data.logs,'history');setMeta(data.meta);setUpdated(Date.now()/1000);setHistoryError('');
      if(progressAtStart===progressRevision.current){telemetry.current=new Map([...telemetry.current].filter(([,p])=>p.done));for(const p of data.active_progress)updateProgress(telemetry.current,p);if(!pausedRef.current)setProgress([...telemetry.current.values()]);}
    }catch(e){if(e.name!=='AbortError')setHistoryError(e.message);}finally{if(revision===fetchState.current.revision)setLoading(false);}
  },[merge]);
  useEffect(()=>{limitRef.current=limit;loadHistory();},[limit,loadHistory]);
  useEffect(()=>{filtersRef.current={...filtersRef.current,level,source,component};loadHistory();},[level,source,component,loadHistory]);
  useEffect(()=>{const timer=setTimeout(()=>{const next=query.trim();if(filtersRef.current.keyword===next)return;filtersRef.current={...filtersRef.current,keyword:next};loadHistory();},350);return()=>clearTimeout(timer);},[query,loadHistory]);
  useEffect(()=>{
    const stream=new EventSource('/api/logs/stream');
    stream.onopen=()=>{setConnection('live');setStreamError('');loadHistory();};
    stream.onerror=()=>{setConnection('reconnecting');setStreamError('实时日志流已断开，正在重连。历史记录仍可查看。');};
    stream.onmessage=event=>{try{const row=JSON.parse(event.data);if(row.ephemeral){progressRevision.current++;updateProgress(telemetry.current,row);if(!pausedRef.current)setProgress([...telemetry.current.values()]);}else merge([row],'stream');}catch(e){setStreamError(`日志流解析失败: ${e.message}`);}};
    return()=>{stream.close();fetchState.current.controller?.abort();};
  },[loadHistory,merge]);
  const runtimeTopology=JSON.stringify(runtimeAvailability.domains
    .map(({domain_id,instance_id,generation,status})=>[domain_id,instance_id??null,generation??null,status])
    .sort(([left],[right])=>String(left).localeCompare(String(right))));
  useEffect(()=>{let alive=true;const controller=new AbortController();get('/api/assembly',controller.signal).then(data=>{if(alive){setAssembly(data);setAssemblyError('');}}).catch(e=>{if(alive&&e.name!=='AbortError')setAssemblyError(e.message);});return()=>{alive=false;controller.abort();};},[runtimeAvailability.streamId,runtimeTopology]);
  const scrollToBottom=useCallback(()=>{const el=viewport.current;if(!el)return;programmaticScroll.current=true;el.scrollTop=el.scrollHeight;requestAnimationFrame(()=>{requestAnimationFrame(()=>{programmaticScroll.current=false;});});},[]);
  const filtered=useMemo(()=>filterLogs(rows.filter(isOrdinaryLog),{source,level,component,query}),[rows,source,level,component,query]);
  useEffect(()=>{if(autoScroll&&!paused)scrollToBottom();},[filtered,autoScroll,paused,scrollToBottom]);
  const components=[...new Set([...[...rows.filter(isOrdinaryLog),...progress].filter(r=>!source||(r.source_domain||'unknown')===source).map(r=>r.component).filter(Boolean),...(component?[component]:[])])].sort();
  const visibleProgress=filterLogs(progress,{source,component,query});

  const togglePause=()=>{const value=!pausedRef.current;pausedRef.current=value;setPaused(value);if(!value){setRows([...records.current.values()].sort((a,b)=>a.ts-b.ts));setProgress([...telemetry.current.values()]);setPending(0);loadHistory();}};
  const displayed=view==='progress'?visibleProgress:view==='lifecycle'?filtered.filter(r=>r.causal?.message_id):filtered;
  const exportLogs=()=>{const blob=new Blob([JSON.stringify({source:'kernel.hub_logs + native ABI + Web SSE',filters:{source,level,component,query},window:meta,view,logs:displayed},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='atelier-visible-logs.json';a.click();URL.revokeObjectURL(url);};
  return <AtelierShell workspace="运行观察" navigation={<RuntimeNavigation active="logs"/>} header={<div className="topbar"><div className="breadcrumb">运行观察 <Icon name="chevron" size={13}/><strong>日志与装配</strong></div><div className="top-actions"><Badge tone={connection==='live'?'success':'warning'}>{connection==='live'?'实时流已连接':connection==='connecting'?'正在连接':'断线重连中'}</Badge><Button size="icon" aria-label="切换日志页主题" onClick={()=>setTheme(theme==='light'?'dark':'light')}><Icon name={theme==='light'?'moon':'sun'}/></Button></div></div>}>
    <header className="logs-title"><div><div className="eyebrow">OBSERVABILITY / KERNEL</div><h1>运行日志</h1><p>观察域是否就绪，跟踪管线与引擎的真实执行记录。</p></div><a className="btn" href="/#pipeline">打开管线测试 <Icon name="arrow" size={15}/></a></header>
    <DomainAssemblyPanel onDomainAction={async(id,action)=>{await controlDomain(id,action);setAssembly(await get('/api/assembly'));}} snapshot={assembly} error={assemblyError} refreshInterval={0}/>
    <div className="logs-section-head"><div><h2>日志流</h2><p>北京时间 · 历史持久化记录 + 实时追加 · 当前缓存 {rows.length} 条</p></div><div className="row wrap"><Button onClick={togglePause}>{paused?`恢复显示${pending?' · '+pending+' 条缓冲':''}`:'暂停显示'}</Button><Button disabled={loading} onClick={loadHistory}>{loading?'读取中…':'刷新历史'}</Button><Button icon="upload" disabled={!displayed.length} onClick={exportLogs}>导出筛选结果</Button></div></div>
    <Panel className="log-console"><div className="log-view-switch" aria-label="日志展示形式">{[["records","日志记录"],["lifecycle","生命周期"],["progress","实时进度"]].map(([id,label])=><Button key={id} variant={view===id?"primary":"ghost"} aria-pressed={view===id} onClick={()=>setView(id)}>{label} · {id==="records"?filtered.length:id==="lifecycle"?filtered.filter(r=>r.causal?.message_id).length:visibleProgress.length}</Button>)}</div><div className="log-filters"><label>来源域<Select value={source} onChange={e=>{setSource(e.target.value);setComponent('');}} options={[{value:"",label:"全部来源"},...[...new Set([...rows.filter(isOrdinaryLog),...progress].map(r=>r.source_domain||"unknown"))].sort().map(value=>({value,label:value==="unknown"?"未知（旧日志）":value}))]}/></label><label>级别<Select disabled={view==='progress'} value={level} onChange={e=>setLevel(e.target.value)} options={[{value:'',label:'全部级别'},'DEBUG','INFO','WARNING','ERROR','CRITICAL']}/></label><label>组件 component<Select value={component} onChange={e=>setComponent(e.target.value)} options={[{value:'',label:'全部组件'},...components]}/></label><label className="log-search">关键词<Input aria-label="搜索日志关键词" placeholder="消息 / phase / 组件" value={query} onChange={e=>setQuery(e.target.value)}/></label><label>历史窗口<Select value={String(limit)} onChange={e=>setLimit(Number(e.target.value))} options={[{value:'200',label:'最近 200 条'},{value:'500',label:'最近 500 条'},{value:'2000',label:'最近 2000 条'}]}/></label></div>
      <div className="log-meta"><span>{displayed.length} 条匹配{paused?' · 显示已暂停':''}</span><Checkbox label="自动滚动" checked={autoScroll} onChange={e=>{const next=e.target.checked;setAutoScroll(next);if(next)scrollToBottom();}}/><Button size="small" variant="ghost" onClick={()=>{setSource('');setLevel('');setComponent('');setQuery('');}}>重置筛选</Button></div>
      {(historyError||streamError)&&<div className="log-errors" role="alert">{historyError&&<p>历史读取失败：{historyError}</p>}{streamError&&<p>{streamError}</p>}</div>}
      <div className="log-window-note">历史接口仅提供最近 {limit} 条，无跨页游标；筛选只作用于已载入记录。source_domain 由内核绑定实际发送域；升级前的日志来源未知。{removed>0&&` 本页已移出 ${removed} 条较旧记录以限制内存。`}</div>
      <div ref={viewport} className="log-viewport" tabIndex={0} aria-label="日志记录列表" onScroll={e=>{if(programmaticScroll.current)return;const gap=e.currentTarget.scrollHeight-e.currentTarget.scrollTop-e.currentTarget.clientHeight;if(autoScroll&&gap>90)setAutoScroll(false);else if(!autoScroll&&gap<=40)setAutoScroll(true);}}>
        {view==='lifecycle'&&<div className="stack">{buildLogCards(rows,{filters:{source,level,component,query}}).filter(item=>item.messageId).map(item=><CausalLogCard key={item.key} item={item} onDetails={setSelected}/>)}</div>} {view==='progress'&&<ProgressView rows={visibleProgress} connection={connection}/>} {view==='records'&&<><table className="log-table"><thead><tr><th>时间 / 北京时间</th><th>级别</th><th>来源域 / 组件</th><th>消息与生命周期</th><th>详情</th></tr></thead><tbody>{filtered.map(row=><tr key={logKey(row)} className={['ERROR','CRITICAL'].includes(String(row.level||'').toUpperCase())?'log-row-error':''}><td><time>{date(row.ts)}</time><small>{row.id?`#${row.id}`:'实时 · 等待历史索引'}</small></td><td><Badge tone={levelTone(row.level)}>{String(row.level||'').toUpperCase()}</Badge></td><td><strong>{row.source_domain||'未知（旧日志）'}</strong><small>{row.component||'—'}</small></td><td><div className="log-message">{row.message}</div>{row.phase&&<code className="log-phase">{row.phase}</code>}</td><td><Button size="small" aria-label={`查看日志详情 ${row.id||row.ts}`} onClick={()=>setSelected(row)}>查看</Button></td></tr>)}</tbody></table>{!filtered.length&&<div className="empty"><Icon name="book"/><b>{loading?'正在读取内核日志':rows.length?'没有符合筛选条件的日志':historyError?'无法读取日志':'当前窗口没有日志'}</b><p>{rows.length?'可以重置筛选或扩大历史窗口。':'状态与错误均来自实际接口响应。'}</p></div>}</>}</div>
      <div className="log-bottom"><span>历史：{meta?'kernel.hub_logs':'尚未读取成功'} · 实时：原生 ABI → Web SSE</span><span>{updated?`上次同步 ${date(updated)}`:'等待同步'}</span></div>
    </Panel>
    <Drawer open={!!selected} onClose={()=>setSelected(null)} title="结构化日志详情">{selected&&<><DetailList items={[["来源域",selected.source_domain||"未知（旧日志）"],["时间",date(selected.ts)],["级别",selected.level],["组件",selected.component],["phase",selected.phase||'—'],["持久化 ID",selected.id||'尚未从历史确认']]}/><pre className="log-detail-json">{JSON.stringify(selected,null,2)}</pre></>}</Drawer>
  </AtelierShell>;
}
import '../../styles/logs.css';
