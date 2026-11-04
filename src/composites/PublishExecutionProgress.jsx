import React from 'react';
import {Badge} from '../ui';

const windows={upload:'上传文件',information:'填写信息',cover:'选择封面',declaration:'切换声明',wait_upload:'等待上传',media:'媒体处理',submit:'点击发布'};
const actionLabels={set_text:'同对象填写',bind_target:'准备目标（未执行操作）',click:'点击',double_click:'双击',type:'输入',input:'输入',press:'按键',key:'按键',scroll:'滚动',drag:'拖拽',wait:'等待'};
const resultLabels={verified:'原子自验通过',uncertain:'原子自验结果不明',success:'成功',succeeded:'成功',completed:'完成',failed:'失败',error:'失败',skipped:'跳过',unexecuted:'未执行'};
const actionReasons={previous_effect_completed:'先前动作已完成目标'};
const cacheStates={hit:'完整回放',partial_hit:'部分回放',miss:'未命中',invalid:'已失效',excluded:'不回放'};
const cacheReasons={not_recorded:'尚无可用缓存',control_identity_missing:'部分控件缺少唯一身份',previously_invalidated:'旧缓存已失效',irreversible_submission:'最终提交单独确认',CONTROL_NOT_FOUND:'控件尚未出现或已移除',LOCATOR_AMBIGUOUS:'控件匹配不唯一'};
const sources={program:'程序',cache:'缓存',model:'模型',repair:'修复'};
const validCount=value=>typeof value==='number'&&Number.isInteger(value)&&value>=0;

/** Optional execution telemetry; missing historical fields remain absent. */
export function PublishExecutionProgress({progress,detailed=false}){
  if(!progress||typeof progress!=='object')return null;
  const completed=Array.isArray(progress.window_completed)?progress.window_completed.filter(id=>typeof id==='string'):null;
  const remaining=Array.isArray(progress.window_remaining)?progress.window_remaining.filter(id=>typeof id==='string'):null;
  const lastAction=progress.last_action&&typeof progress.last_action==='object'?progress.last_action:null;
  const verification=lastAction?.verification&&typeof lastAction.verification==='object'?lastAction.verification:null;
  const objectRef=lastAction?.object_ref;
  const batch=progress.action_batch&&typeof progress.action_batch==='object'?progress.action_batch:null;
  const actionResult=lastAction?.result==='failed'&&verification?'原子自验失败':resultLabels[lastAction?.result]||lastAction?.result;
  const hasCounts=['model_calls','repair_count','atomic_actions','cache_atomic_actions','failed_actions','no_progress_count'].some(key=>validCount(progress[key]));
  if(!progress.window_id&&!progress.execution_source&&!hasCounts&&!lastAction&&!batch)return null;
  return <section className="publish-execution-progress" aria-label="发布执行进度">
    <div className="publish-execution-facts">
      {progress.window_id&&<Badge tone="neutral">{windows[progress.window_id]||progress.window_id}</Badge>}
      {progress.execution_source&&<span>执行来源：{sources[progress.execution_source]||progress.execution_source}</span>}
      {validCount(progress.model_calls)&&<span>模型调用 {progress.model_calls} 次</span>}
      {validCount(progress.base_model_calls)&&<span>基础调用 {progress.base_model_calls} 次</span>}
      {validCount(progress.phase_index)&&validCount(progress.total_phases)&&<span>阶段 {progress.phase_index} / {progress.total_phases}</span>}
      {validCount(progress.repair_count)&&<span>修复 {progress.repair_count} 次</span>}
      {validCount(progress.atomic_actions)&&<span>已执行操作 {progress.atomic_actions} 次</span>}
      {validCount(progress.cache_atomic_actions)&&<span>缓存执行 {progress.cache_atomic_actions} 次</span>}
      {progress.cache_diagnostic&&<span>当前缓存：{cacheStates[progress.cache_diagnostic.status]||'待确认'}{cacheReasons[progress.cache_diagnostic.reason]?` · ${cacheReasons[progress.cache_diagnostic.reason]}`:''}</span>}
      {validCount(progress.failed_actions)&&<span>失败操作 {progress.failed_actions} 次</span>}
      {completed&&<span>窗口完成项目 {completed.length} 项</span>}
      {remaining&&<span>窗口剩余项目 {remaining.length} 项</span>}
    </div>
    {batch&&<div className="publish-execution-facts" aria-label="本批动作回执">
      {[['returned','本批返回'],['executed','执行'],['succeeded','成功'],['failed','失败'],['skipped','跳过'],['unexecuted','未执行'],['atomic_calls','原子调用']].filter(([key])=>validCount(batch[key])).map(([key,label])=><span key={key}>{label} {batch[key]} 步</span>)}
    </div>}
    {detailed&&<dl className="publish-execution-steps">
      {progress.phase_model_calls&&typeof progress.phase_model_calls==='object'&&<div><dt>各阶段模型调用</dt><dd>{Object.entries(progress.phase_model_calls).filter(([,count])=>validCount(count)).map(([phase,count])=><span key={phase}>{windows[phase]||phase} {count} 次　</span>)}</dd></div>}
      {validCount(progress.no_progress_count)&&<div><dt>连续无进展</dt><dd>{progress.no_progress_count} 次</dd></div>}
      {lastAction&&<div><dt>最近操作</dt><dd>{[actionLabels[lastAction.kind]||lastAction.kind,actionResult,lastAction.code].filter(value=>typeof value==='string'&&value).join(' · ')||'—'}</dd></div>}
      {lastAction?.action_id&&<div><dt>操作标识</dt><dd>{String(lastAction.action_id)}</dd></div>}
      {objectRef&&<div><dt>操作对象</dt><dd>{objectRef.page_epoch!=null&&<span>页面代次 {String(objectRef.page_epoch)} · </span>}{objectRef.object_id!=null?String(objectRef.object_id):'对象标识缺失'}</dd></div>}
      {verification&&<>
        {typeof verification.proof==='string'&&<div><dt>自验证据</dt><dd>{verification.proof}</dd></div>}
        {['expected_length','actual_length','first_difference','max_length'].some(key=>validCount(verification[key]))&&<div><dt>文本长度诊断</dt><dd>{[['expected_length','预期长度'],['actual_length','实际长度'],['first_difference','首个差异位置'],['max_length','长度上限']].filter(([key])=>validCount(verification[key])).map(([key,label])=><span key={key}>{label} {verification[key]}　</span>)}</dd></div>}
        {typeof verification.changed==='boolean'&&<div><dt>对象内容变化</dt><dd>{verification.changed?'已变化':'未变化'}</dd></div>}
      </>}
      {completed?.length>0&&<div><dt>已完成项目</dt><dd>{completed.join('、')}</dd></div>}
      {remaining?.length>0&&<div><dt>剩余项目</dt><dd>{remaining.join('、')}</dd></div>}
      {Array.isArray(batch?.actions)&&batch.actions.length>0&&<div><dt>本批逐项结果</dt><dd><ol>{batch.actions.map((action,i)=><li key={i}>{i+1}. {actionLabels[action.kind]||action.kind} · {resultLabels[action.status]||action.status}{action.code?` · ${action.code}`:''}{actionReasons[action.reason]?` · ${actionReasons[action.reason]}`:''}</li>)}</ol></dd></div>}
    </dl>}
  </section>;
}
