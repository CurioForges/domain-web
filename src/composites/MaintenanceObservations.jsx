import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Badge,Field,Panel,Select} from '../ui';
import {latestMetrics,lifecycleCounts,messageRateSeries,messageTypeComposition} from '../maintenance-model.mjs';
import '../styles/maintenance.css';

const STATUS_LABELS={sent:'已发送',received:'已接收',started:'已开始',completed:'已完成',targetinvalid:'目标无效',executionfailed:'执行失败'};
const STATUS_TONES={sent:'info',received:'info',started:'warning',completed:'success',targetinvalid:'danger',executionfailed:'danger'};
const SEVERITIES=['critical','error','warning','info'];
const SEVERITY_LABELS={critical:'严重',error:'错误',warning:'警告',info:'提示'};
const number=value=>Number(value||0).toLocaleString('zh-CN');
const time=value=>Number.isFinite(value)?new Date(value).toLocaleTimeString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'}):'—';

/** Aggregated view of the bounded Kernel observation stream; deliberately renders no event table. */
export function MaintenanceObservations({snapshot={messages:[],message_rates:[],progress:[],telemetry:[],notifications:[]},connection='connecting',progressError=''}) {
  const [source,setSource]=useState(''),[now,setNow]=useState(Date.now());
  useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
  const sources=useMemo(()=>[...new Set([...snapshot.messages,...snapshot.progress,...snapshot.telemetry,...snapshot.notifications].map(row=>row.source_domain).filter(Boolean))].sort(),[snapshot]);
  const rates=useMemo(()=>messageRateSeries(snapshot.message_rates||[],now,60,source),[snapshot.message_rates,now,source]);
  // 速率以内核累计计数为准（观察流有损，只用来展示样本与丢弃量）。
  const kernelRates=useMemo(()=>messageRateSeries((snapshot.kernel_rates||[]).map(row=>({second:row.second,source_domain:'kernel',count:row.sent})),now,60,''),[snapshot.kernel_rates,now]);
  const kernelDone=useMemo(()=>messageRateSeries((snapshot.kernel_rates||[]).map(row=>({second:row.second,source_domain:'kernel',count:row.done})),now,60,''),[snapshot.kernel_rates,now]);
  const droppedTotal=Number.isFinite(Number(snapshot.kernel_counters?.dropped))?Number(snapshot.kernel_counters.dropped):null;
  const emittedTotal=Number.isFinite(Number(snapshot.kernel_counters?.emitted))?Number(snapshot.kernel_counters.emitted):null;
  const sampleCoverage=(emittedTotal===null||!emittedTotal)?null:Math.max(0,1-(droppedTotal||0)/emittedTotal);
  const lifecycle=useMemo(()=>lifecycleCounts(snapshot.messages,source),[snapshot.messages,source]);
  const types=useMemo(()=>messageTypeComposition(snapshot.messages,source),[snapshot.messages,source]);
  const visibleProgress=snapshot.progress.filter(row=>!source||row.source_domain===source);
  const waiting=visibleProgress.filter(row=>row.waiting).length;
  const telemetry=snapshot.telemetry.filter(row=>!source||row.source_domain===source);
  const metrics=latestMetrics(telemetry);
  const notifications=snapshot.notifications.filter(row=>!source||row.source_domain===source);
  const severities=Object.fromEntries(SEVERITIES.map(level=>[level,notifications.filter(row=>String(row.severity||'').toLowerCase()===level).length]));
  const maxRate=Math.max(1,...kernelRates.buckets.map(bucket=>bucket.count));
  const lifecycleTotal=Object.values(lifecycle).reduce((sum,count)=>sum+count,0);
  // 观察流有损：高负载时窗口样本远小于内核投递量，明细只作示意。
  const sampleShort=kernelRates.total>=200&&lifecycleTotal<kernelRates.total*0.5;
  const sampleRatio=kernelRates.total?Math.min(1,lifecycleTotal/kernelRates.total):1;
  // 样本越少、负载越高，描边闪得越快（0.7s ～ 2.0s），用节奏表达负载变化。
  const samplePulseSeconds=Math.min(2,Math.max(.7,.7+sampleRatio*2.6));
  const samplePulsePeriod=Math.round(samplePulseSeconds*500); // 半周期（毫秒）
  const typeGridRef=useRef(null);
  useEffect(()=>{
    const node=typeGridRef.current;
    if(!node) return;
    if(!sampleShort){node.classList.remove('is-sample-hot');return;}
    let hot=false;
    const timer=window.setInterval(()=>{hot=!hot;node.classList.toggle('is-sample-hot',hot);},samplePulsePeriod);
    return ()=>{window.clearInterval(timer);node.classList.remove('is-sample-hot');};
  },[sampleShort,samplePulsePeriod]);
  const sampleHint=`观察流有损：最近 60 秒内核投递 ${number(kernelRates.total)} 条，当前窗口仅保留 ${number(lifecycleTotal)} 条样本`;

  const chartDescription=kernelRates.buckets.map(bucket=>`${time(bucket.second*1000)} ${bucket.count}条`).join('，');

  return <Panel className="maintenance-observations maintenance-dashboard">
    <header className="maintenance-heading"><div><h2>运行统计</h2><p>投递速率来自内核累计计数；消息生命周期、活动进度、遥测与通知来自有界的观察流副本。</p></div><Badge tone={connection==='live'?'success':'warning'}>{connection==='live'?'观察流已连接':connection==='reconnecting'?'正在重连 · 保留当前统计':'正在连接观察流'}</Badge></header>
    <div className="maintenance-dashboard-filter"><Field label="来源域"><Select value={source} options={[{value:'',label:'全部来源'},...sources.map(value=>({value,label:value}))]} onChange={event=>setSource(event.target.value)}/></Field><span>速率来自内核累计计数（每秒采样） · 明细来自观察流</span></div>

    <section className="maintenance-rate-section">
      <header><div><h3>每秒投递消息数</h3><p>内核累计计数（sent_total）逐秒差值；观察流有损，只作明细</p></div><strong>{number(kernelRates.current)} <small>条 / 秒</small></strong></header>
      <div className="maintenance-rate-chart" role="img" aria-label={`最近60秒每秒发送消息数：${chartDescription}`}>
        {kernelRates.buckets.map(bucket=><span key={bucket.second} className="maintenance-rate-bar" title={`${time(bucket.second*1000)} · ${number(bucket.count)} 条`}><i style={{height:bucket.count?`${Math.max(3,bucket.count/maxRate*100)}%`:'0%'}}/></span>)}
      </div>
      {!kernelRates.total&&<span className="maintenance-rate-empty">最近 60 秒没有内核投递计数</span>}
      <div className="maintenance-rate-axis"><span>60 秒前</span><span>40 秒前</span><span>20 秒前</span><span>当前</span></div>
    </section>

    <div className="maintenance-stat-tiles">
      <article><span>本秒投递</span><strong>{number(kernelRates.current)}</strong><small>内核累计计数差值</small></article>
      <article><span>最近 60 秒</span><strong>{number(kernelRates.total)}</strong><small>已投递消息（内核计数）</small></article>
      <article><span>峰值速率</span><strong>{number(kernelRates.peak)}</strong><small>条 / 秒</small></article>
      <article><span>活动进度</span><strong>{number(visibleProgress.length)}</strong><small>{number(waiting)} 项等待中</small></article>
    </div>

    <section className="maintenance-type-section">
      <header><div><h3>消息类型构成</h3><p>按唯一消息 ID 统计当前窗口；Ping 根据目标 *.ping 识别，QueryHandlers 按消息类型识别</p></div><span>{number(types.total)} 条消息</span></header>
      <div ref={typeGridRef} className={`maintenance-type-grid${sampleShort?' is-sample-short':''}`} title={sampleShort?sampleHint:undefined}>{types.categories.map(category=><article key={category.key}>
        <header><strong>{category.label}</strong><b>{category.percentage.toFixed(1)}%</b></header>
        <div className="maintenance-type-meter" aria-label={`${category.label} ${category.percentage.toFixed(1)}%`}><i style={{width:`${category.percentage}%`}}/></div>
        <p><strong>{number(category.count)}</strong> 条 · {category.description}</p>
      </article>)}</div>
    </section>

    <div className="maintenance-summary-grid">
      <section className="maintenance-summary-section">
        <header><div><h3>消息生命周期</h3><p>按当前有限实时窗口内每条消息的最新阶段统计</p></div><span>{number(lifecycleTotal)} 条</span></header>
        {lifecycleTotal?<div className="maintenance-lifecycle-list">{Object.entries(STATUS_LABELS).map(([key,label])=>{
          const count=lifecycle[key]||0;const share=count/lifecycleTotal*100;
          return <div className="maintenance-lifecycle-row" key={key}><Badge tone={STATUS_TONES[key]}>{label}</Badge><div className="maintenance-summary-meter"><i className={`is-${key}`} style={{width:`${share}%`}}/></div><strong>{number(count)}</strong></div>;
        })}</div>:<p className="maintenance-summary-empty">当前窗口尚无可汇总的消息阶段。</p>}
      </section>

      <section className="maintenance-summary-section">
        <header><div><h3>其他运行数据</h3><p>仅汇总本 Web 实例当前保留的观察窗口</p></div></header>
        {progressError&&<p role="alert" className="maintenance-summary-error">活动进度快照读取失败：{progressError}；实时上报仍会更新统计。</p>}
        <div className="maintenance-observation-metrics">
          <article><span>遥测样本</span><strong>{number(telemetry.length)}</strong><small>{number(metrics.length)} 个指标系列 · {number(new Set(telemetry.map(row=>row.source_domain).filter(Boolean)).size)} 个来源域</small></article>
          <article><span>通知告警</span><strong>{number(notifications.length)}</strong><small>{SEVERITIES.map(level=>`${SEVERITY_LABELS[level]} ${number(severities[level])}`).join(' · ')}</small></article>
          <article><span>进度来源</span><strong>{number(new Set(visibleProgress.map(row=>row.source_domain).filter(Boolean)).size)}</strong><small>{number(visibleProgress.length)} 项活动 · {number(waiting)} 项等待</small></article>
        </div>
      </section>
    </div>
    <footer className="maintenance-stat-footnote">消息速率来自内核累计计数（每秒采样），窗口最近 60 秒；观察流样本 {number(rates.current)}/秒，已丢弃 {droppedTotal===null?'未知':number(droppedTotal)} 条，样本覆盖率 {sampleCoverage===null?'未知':`${(sampleCoverage*100).toFixed(1)}%`}（订阅缓冲 64 深，消费不及时即丢）。生命周期、遥测、通知与进度数字均来自有界实时副本。域没有上报的数据不会生成推测值。</footer>
  </Panel>;
}
