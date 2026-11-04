import {phaseInfo,phaseState,progressState} from './log-model.mjs';
import React from 'react';
import {Badge,Button,Progress} from './library';
import './log-views.css';
export function LifecycleView({rows,onSelect,date}){
  const phases=rows.filter(row=>phaseInfo(row.phase));
  return <div className="lifecycle-view"><p className="view-explanation">按时间展示原始阶段事件。没有执行关联 ID 的 start / finish 不自动配对，也不据此计算耗时。</p>{phases.length?phases.map(row=>{const state=phaseState(row.phase);return <article key={JSON.stringify([row.source_domain,row.ts,row.id,row.message,row.phase])} className={`phase-event phase-${state.label==='开始'?'start':state.label==='结束'?'finish':'other'}`}><span className="phase-dot"/><div><div className="row wrap"><Badge tone={state.tone}>{state.label}</Badge><strong>{row.source_domain||'未知（旧日志）'} / {row.component||'—'}</strong><time>{date(row.ts)}</time></div><p>{row.message}</p><code>{row.phase}</code></div><Button size="small" onClick={()=>onSelect(row)}>查看</Button></article>}):<p className="view-empty">当前筛选窗口没有生命周期事件。域上报 phase 后会在这里显示。</p>}</div>;
}
export function ProgressView({rows,connection}){
  return <div className="live-progress-view"><p className="view-explanation">临时遥测，不落库。等待资源、处理动画与百分比分别展示；完成后移至最近完成列表（最多 32 条，刷新清空）。进度不按严重级别筛选。{connection!=='live'&&' 连接已断开，以下是最后收到的状态，可能已过期。'}</p>{rows.length?[false,true].map(done=>{const group=rows.filter(row=>!!row.done===done);return group.length?<section key={String(done)}><h3 className="view-explanation">{done?'最近完成':'进行中'} · {group.length}</h3><div className="live-progress-grid">{group.map(row=>{const state=progressState(row);return <article className="live-progress-card" key={row.key}><div className="row wrap"><strong>{row.source_domain||'未知'} / {row.component||'—'}</strong><Badge tone={state.tone}>{state.label}</Badge></div><p>{row.message}</p><code>{row.key}</code><Progress value={state.value} label={state.label} indeterminate={state.indeterminate} indeterminateLabel={state.label}/></article>})}</div></section>:null;}):<p className="view-empty">当前没有实时进度。这里会显示域实际发送的进度事件。</p>}</div>;
}
