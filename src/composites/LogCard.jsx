import {AudioWaveform} from './AudioWaveform';
import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Badge,Button,Icon,Progress} from '../ui';
import {extractLogFiles,logCardMode,elapsedLabel,expandedLogChildrenHeight} from '../log-card-model.mjs';
import {phaseState,progressState} from '../log-model.mjs';

const logTimeFormatter=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'});

/** Single record projection. Pairing timestamps and file URL authorization belong to the caller. */
export function LogCard({record,startedAt,endedAt,outcome,frozenAt,estimatedEnd,entries,records,displayMode,stages,expanded:controlledExpanded,onExpandedChange,resolveMedia,onDetails,childrenContent,expandable=false,statusLabel,now:fixedNow}){
  const [localExpanded,setLocalExpanded]=useState(false);
  const expanded=controlledExpanded??localExpanded;
  const childrenRef=useRef(null);
  const nested=entries??(records?.length>1?records.map((row,index)=>({key:`${row.id??row.ts}:${index}`,record:row,displayMode:'record'})):[]);
  useLayoutEffect(()=>{
    const section=childrenRef.current,viewport=section?.closest('[data-log-scroll]');
    if(!expanded||!section||!viewport)return undefined;
    const update=()=>{
      const bounds=viewport.getBoundingClientRect();
      const next=`${expandedLogChildrenHeight(bounds.height,bounds.bottom,section.getBoundingClientRect().top)}px`;
      if(section.style.getPropertyValue('--log-children-height')!==next)section.style.setProperty('--log-children-height',next);
    };
    update();
    if(typeof ResizeObserver==='undefined')return undefined;
    const observer=new ResizeObserver(update);observer.observe(viewport);
    const content=section.closest('.log-stream-content');if(content)observer.observe(content);
    return()=>{observer.disconnect();section.style.removeProperty('--log-children-height');};
  },[expanded,nested.length]);
  const mode=displayMode??logCardMode(record),phase=phaseState(record.phase),state=progressState(record);
  const start=startedAt??(phase.label==='开始'?record.ts:null);
  const end=endedAt??(['已完成','已失败','已取消','已中断'].includes(phase.label)?record.ts:null);
  const [clock,setClock]=useState(Date.now()/1000),[selected,setSelected]=useState(null),[failed,setFailed]=useState('');
  useEffect(()=>{if(fixedNow!==undefined||(mode!=='lifecycle'&&mode!=='progress')||start==null||end!=null||frozenAt!=null)return;setClock(Date.now()/1000);const timer=setInterval(()=>setClock(Date.now()/1000),50);return()=>clearInterval(timer);},[mode,start,end,fixedNow,frozenAt]);
  const files=useMemo(()=>extractLogFiles(record.message),[record.message]);
  const file=files.find(item=>item.path===selected)||files[0];
  // Paths are data, never network URLs by default; the application supplies an authorized URL.
  const src=file&&resolveMedia?.(file.path,file);
  const mediaRef=useRef(null),wheelState=useRef({delta:0,last:0,switched:0});
  useEffect(()=>{
    const element=mediaRef.current;if(!element||files.length<2)return;
    const wheel=event=>{
      if(event.ctrlKey||!event.deltaY)return;
      event.preventDefault();
      const now=performance.now(),state=wheelState.current;
      if(now-state.last>180)state.delta=0;
      state.last=now;
      if(now-state.switched<400)return;
      const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?78:1);
      if(Math.sign(delta)!==Math.sign(state.delta))state.delta=0;
      state.delta+=delta;if(Math.abs(state.delta)<24)return;
      const step=Math.sign(state.delta);state.delta=0;state.switched=now;
      setSelected(previous=>{const index=Math.max(0,files.findIndex(item=>item.path===previous));return files[(index+step+files.length)%files.length].path;});
    };
    element.addEventListener('wheel',wheel,{passive:false});
    return()=>element.removeEventListener('wheel',wheel);
  },[files]);
  useEffect(()=>setFailed(''),[file?.path,src]);
  const level=String(record.level||'').toUpperCase();
  const tone=['ERROR','CRITICAL'].includes(level)?'danger':['WARN','WARNING'].includes(level)?'warning':'neutral';
  const duration=start==null?null:(end??frozenAt??fixedNow??clock)-start;
  return <article className={`log-card log-card-${mode}`} aria-label="日志卡片" data-mode={mode}>
    <header className="log-card-header"><span className="log-card-mark"><Icon name={mode==='progress'?'sliders':mode==='lifecycle'?'play':'book'} size={16}/></span><strong>{record.source_domain||'未知来源'}<span> / {record.component||'—'}</span></strong><Badge tone={tone}>{level||'INFO'}</Badge>{mode==='lifecycle'&&<strong className="log-card-timer" aria-label="阶段计时">{duration==null?'耗时未知':`${estimatedEnd?'≤ ':''}${elapsedLabel(duration)}`}</strong>}{mode==='progress'&&duration!=null&&<strong className="log-card-timer" aria-label="调用计时">{estimatedEnd?'≤ ':''}{elapsedLabel(duration)}</strong>}{mode==='progress'&&!state.indeterminate&&<span className="log-card-percent">{Number.isFinite(state.value)?`${state.value}%`:'—'}</span>}<time>{Number.isFinite(record.ts)?logTimeFormatter.format(new Date(record.ts*1000)):'时间未知'}</time></header>
    <div className={`log-card-body ${file?'has-media':''}`}><div className="log-card-content"><div className="log-card-kind"><span>{mode==='progress'?'实时进度':mode==='lifecycle'?'生命周期':'运行日志'}</span>{mode==='lifecycle'&&<><Badge tone={outcome==='completed'?'success':['failed','cancelled','interrupted'].includes(outcome)?'danger':outcome==='unknown'?'warning':phase.tone}>{(statusLabel||({completed:'已完成',failed:'已失败',cancelled:'已取消',interrupted:'已中断',unknown:'状态待确认'})[outcome]||(end!=null?'已完成':phase.label==='开始'?'运行中':phase.label))}</Badge></>}{mode==='progress'&&<Badge tone={state.tone}>{state.label}</Badge>}</div>
    <p className="log-card-message">{record.message}</p>
    {stages?.total>0&&mode!=='progress'&&<div className="log-card-stages"><Progress value={Math.round(((stages.completed+(stages.failed||0))/stages.total)*100)} label={`阶段 ${stages.completed}/${stages.total}${stages.failed?` · ${stages.failed} 失败`:''}`} /></div>}
    {mode==='lifecycle'&&record.phase&&<code className="log-card-phase">{record.phase}</code>}
    </div>{file&&<section ref={mediaRef} className="log-card-media" aria-label="日志媒体预览" title={`${file.path}${files.length>1?' · 在此滚动切换日志文件':''}`} tabIndex={files.length>1?0:undefined} onKeyDown={event=>{if(files.length>1&&['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();const index=files.indexOf(file);setSelected(files[(index+(event.key==='ArrowRight'?1:-1)+files.length)%files.length].path);}}}><div className="log-card-preview">
    {!src?<p className="log-card-unavailable">{file.type==='file'?'该文件类型暂不支持内嵌预览':'已识别媒体路径，尚未提供可访问的预览地址'}</p>:failed?<p role="status" className="log-card-unavailable">媒体不可访问或浏览器不支持此格式。{failed}</p>:file.type==='audio'?<div className="log-audio-preview"><AudioWaveform src={src}/><audio key={src} controls preload="none" src={src} aria-label={file.name} onError={()=>setFailed('请检查文件地址。')}/></div>:file.type==='video'?<video key={src} controls preload="metadata" src={src} aria-label={file.name} onError={()=>setFailed('请检查文件地址。')}/>:file.type==='image'?<img key={src} src={src} alt={file.name} loading="lazy" onError={()=>setFailed('请检查文件地址。')}/>:<p className="log-card-unavailable">该文件类型暂不支持内嵌预览</p>}</div></section>}
    </div>{mode==='progress'&&<Progress value={state.value} label={state.label} tone={state.tone} indeterminate={state.indeterminate} indeterminateLabel={state.label}/>}<footer><span>{record.audit_projection?'调用审计 · 聚合展示':`${record.id?`#${record.id}`:'实时记录'} · 原文保留`}</span>{(expandable||nested.length>0)&&<Button size="small" variant="ghost" aria-expanded={expanded} onClick={()=>onExpandedChange?onExpandedChange(!expanded):setLocalExpanded(!expanded)}>{expanded?'收起日志':'展开日志'}{nested.length>0?` · ${nested.length}`:''}</Button>}{onDetails&&<Button size="small" variant="ghost" onClick={()=>onDetails(record)}>查看原始记录 <Icon name="arrow" size={12}/></Button>}</footer>
    {expanded&&(expandable||nested.length>0)&&<section ref={childrenRef} className="log-card-children" aria-label="聚合子日志" tabIndex={0}>{childrenContent??nested.map(item=><LogCard key={item.key} {...item} resolveMedia={resolveMedia} onDetails={onDetails}/>)}</section>}
  </article>;
}
