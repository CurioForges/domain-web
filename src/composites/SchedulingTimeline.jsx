import React,{useMemo} from 'react';
import {Panel,Button,Badge} from '../ui';

const pct=value=>`${Math.round((Number(value)||0)*100)}%`;
const time=value=>value?new Date(Number(value)*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):'—';
const hourLabel=value=>`${String(value).padStart(2,'0')}:00`;

function LoadProfile({outlook}){
  const W=720,H=160,left=0,right=0,top=0,bottom=0,plotH=H,plotW=W;
  const offset=Number(outlook?.tz_offset_beijing??8);
  const x=hour=>left+hour*plotW/24;
  const y=value=>top+(1-Math.min(1,Math.max(0,Number(value)||0)))*plotH;
  const rotate=values=>Array.from({length:24},(_,hour)=>Number(values?.[(hour-offset+24)%24])||0);
  const prediction=outlook?rotate(outlook.today_profile):[],baseline=outlook?rotate(outlook.hourly_base):[];
  const baselinePoints=baseline.map((value,hour)=>`${x(hour)+plotW/48},${y(value)}`).join(' ');
  const idleWindows=outlook?.idle_windows||[];
  const allocations=outlook?.allocations||[];
  return <div className="schedule-profile-wrap">
    <div className="schedule-chart-heading"><strong>全天负载</strong><span>北京时间 · 预测占用</span></div>
    <div className="schedule-chart-layout">
    <div className="schedule-y-axis" aria-hidden="true">{[1,.75,.5,.25,0].map(value=><span key={value}>{pct(value)}</span>)}</div>
    <div className="schedule-plot">
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="24 小时负载预测、历史基线与排产窗口" className="schedule-profile">
      {[0,.25,.5,.75,1].map(value=><line key={value} x1={left} y1={y(value)} x2={W-right} y2={y(value)} className="schedule-gridline"/>)}
      {idleWindows.map((window,index)=>Array.from({length:Math.max(0,Number(window.len_h)||0)},(_,step)=>{
        const hour=((Number(window.start_h||0)+step+offset)%24+24)%24;
        return <rect key={`idle-${index}-${step}`} x={x(hour)} y={top} width={plotW/24} height={plotH} className="schedule-idle-band"><title>{`空闲窗口 · 北京时 ${hourLabel(hour)} · ${window.len_h} 小时`}</title></rect>;
      }))}
      {allocations.map((allocation,index)=>{
        const stamp=Number(allocation.start_ts||allocation.start_at||allocation.data?.start_at||0);
        if(!stamp)return null;
        const date=new Date(stamp*1000),hour=(date.getUTCHours()+offset)%24;
        const duration=Number(allocation.est_duration_min)||Math.max(1,(Number(allocation.end_ts||allocation.end_at||allocation.data?.end_at||0)-stamp)/3600);
        return <rect key={`allocation-${index}`} x={x(hour)} y={top} width={Math.max(plotW/24,plotW*Math.min(24,duration/60)/24)} height={plotH} rx="2" className="schedule-allocation-band"><title>{`${allocation.task_type||allocation.data?.task_type||'任务'} · ${time(stamp)} · ${Math.round(duration)} 分钟`}</title></rect>;
      })}
      {prediction.map((value,hour)=><rect key={`prediction-${hour}`} x={x(hour)+3} y={y(value)} width={Math.max(2,plotW/24-6)} height={Math.max(2,top+plotH-y(value))} rx="3" className="schedule-prediction-bar"><title>{`${hourLabel(hour)} · 预测占用 ${pct(value)}`}</title></rect>)}
      {outlook&&<polyline points={baselinePoints} className="schedule-baseline-line"/>}
      {baseline.map((value,hour)=><circle key={`baseline-${hour}`} cx={x(hour)+plotW/48} cy={y(value)} r="2.5" className="schedule-baseline-dot"><title>{`${hourLabel(hour)} · 历史基线 ${pct(value)}`}</title></circle>)}
      {outlook&&<line x1={left} y1={y(outlook.idle_threshold)} x2={W-right} y2={y(outlook.idle_threshold)} className="schedule-threshold-line"/>}
    </svg>
    {!outlook&&<div className="schedule-chart-empty"><strong>等待负载数据</strong><span>排产循环生成快照后，将显示预测与空闲窗口</span></div>}
    </div>
    <div className="schedule-x-axis" aria-hidden="true">{[0,6,12,18,23].map(hour=><span key={hour}>{hourLabel(hour)}</span>)}</div>
    </div>
    <div className="schedule-chart-legend"><span><i className="prediction"/>当日预测</span><span><i className="baseline"/>历史基线</span><span><i className="threshold"/>空闲阈值 {outlook?pct(outlook.idle_threshold):'—'}</span><span><i className="idle"/>空闲窗</span><span><i className="allocation"/>已分配</span></div>
  </div>;
}

/** Mirrors Studio's read-only scheduler outlook: prediction is computed and persisted by daemons. */
export function SchedulingTimeline({outlook,allocations=[],autoSchedule=null,onRefresh,busy=false,error=''}){
  const pending=useMemo(()=>outlook?.allocations?.length?outlook.allocations:allocations,[outlook,allocations]);
  const windows=outlook?.idle_windows||[];
  return <Panel className="batch-panel scheduling-timeline">
    <header><strong>闲时排产</strong><div className="row"><Badge>{outlook?'快照已更新':'等待快照'}</Badge>{onRefresh&&<Button size="small" disabled={busy} onClick={onRefresh}>{busy?'读取中…':'刷新'}</Button>}</div></header>
    {error&&<p role="status" className="muted">排产数据读取失败：{error}</p>}
    <div className="schedule-kpis">
      <div><strong>{outlook?.profile_days??'—'}</strong><span>剖面天数</span></div>
      <div><strong>{outlook?pct(outlook.utilization):'—'}</strong><span>平均占用</span></div>
      <div><strong>{outlook?`${Number(outlook.median_dur_min||0)} 分`:'—'}</strong><span>任务中位时长</span></div>
      <div><strong>{outlook?.pending_allocations??pending.length}</strong><span>待执行分配</span></div>
      <div><strong>{autoSchedule==null?'—':autoSchedule?'开启':'关闭'}</strong><span>日报自动排产</span></div>
    </div>
    <LoadProfile outlook={outlook}/>
      <div className="schedule-detail-grid">
        <section className="schedule-next-slot"><small>下一个推荐启动点</small><strong>{time(outlook?.next_slot?.start_ts)}</strong><span>{outlook?`${outlook.next_slot?.idle?'处于空闲窗':'当前没有足够的空闲窗'} · 预测占用 ${pct(outlook.next_slot?.occupancy)} · 估时 ${outlook.next_slot?.est_duration_min??outlook.median_dur_min??0} 分钟`:'瞭望快照生成后显示推荐时间、预测占用与估算时长。'}</span></section>
        <section className="schedule-list"><strong>待执行分配（{pending.length}）</strong>{pending.length?pending.map((item,index)=>{const start=item.start_ts||item.start_at||item.data?.start_at;const end=item.end_ts||item.end_at||item.data?.end_at;return <div className="schedule-list-row" key={item.id||`${item.task_type||item.data?.task_type}-${start||index}`}><span>{item.task_type||item.data?.task_type||'任务'}</span><time>{time(start)} · {Math.round(Number(item.est_duration_min)||Math.max(0,(Number(end||0)-Number(start||0))/60))} 分钟</time></div>}):<p className="muted">无待执行分配，或今日尚未排产。</p>}</section>
        <section className="schedule-list"><strong>当日空闲窗（按容量排序）</strong>{windows.length?windows.slice(0,5).map((window,index)=>{const start=((Number(window.start_h||0)+Number(outlook?.tz_offset_beijing??8))%24+24)%24,end=((Number(window.end_h||0)+Number(outlook?.tz_offset_beijing??8))%24+24)%24;return <div className="schedule-list-row" key={window.rank||index}><span>#{window.rank||index+1} · 北京时 {hourLabel(start)}–{hourLabel(end)}</span><time>{window.len_h} 小时 · 平均占用 {pct(window.mean_occ)}</time></div>}):<p className="muted">{outlook?'今日没有低于空闲阈值的连续时段。':'暂无空闲窗数据。'}</p>}</section>
      </div>
    <small className="muted schedule-updated">{outlook?`空闲阈值 ${pct(outlook.idle_threshold)} · 预测更新于 ${time(outlook.computed_at)} · 最近折叠 ${outlook.last_update||'—'}`:'负载剖面、阈值和空闲窗口都由 daemons 写入瞭望快照；本组件仅读取，不生成估算数据。'}</small>
  </Panel>;
}
