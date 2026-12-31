import {progressState} from './log-model.mjs';
import React from 'react';
import {Badge,Progress} from './library';
import './log-views.css';
export function ProgressView({rows,connection}){
  return <div className="live-progress-view"><p className="view-explanation">临时遥测，不落库。等待资源、处理动画与百分比分别展示；完成后移至最近完成列表（最多 32 条，刷新清空）。进度不按严重级别筛选。{connection!=='live'&&' 连接已断开，以下是最后收到的状态，可能已过期。'}</p>{rows.length?[false,true].map(done=>{const group=rows.filter(row=>!!row.done===done);return group.length?<section key={String(done)}><h3 className="view-explanation">{done?'最近完成':'进行中'} · {group.length}</h3><div className="live-progress-grid">{group.map(row=>{const state=progressState(row);return <article className="live-progress-card" key={row.key}><div className="row wrap"><strong>{row.source_domain||'未知'} / {row.component||'—'}</strong><Badge tone={state.tone}>{state.label}</Badge></div><p>{row.message}</p><code>{row.key}</code><Progress value={state.value} label={state.label} indeterminate={state.indeterminate} indeterminateLabel={state.label}/></article>})}</div></section>:null;}):<p className="view-empty">当前没有实时进度。这里会显示域实际发送的进度事件。</p>}</div>;
}
