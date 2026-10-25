import React,{useEffect,useRef,useState} from 'react';
import {TaskResultPanel,SyncedMediaPlayer,CollectionSourceCard,CollectedItemCard,PublishAccountCard,LoginSessionPanel,PublishTaskCard,Panel,Button,Drawer} from '../library';
import {resultSampleOutput,resultSampleMedia} from './result-sample.mjs';
import {invokeHandler as invoke} from './invoke-handler.mjs';

async function json(url,options){const response=await fetch(url,options);const data=await response.json();if(!response.ok)throw new Error(data.error||`HTTP ${response.status}`);return data;}

// Examples only document the pipeline and domain contracts; they never call a domain.
const examples={channels:[{channel_id:'example-channel',channel_name:'样例视频频道',platform:'youtube',enabled:true,poll_interval:1800,last_polled:1700000000,auto_job:false}],sources:[],videos:[{title:'样例采集内容',url:'https://example.com/video',channel_id:'example-channel',duration:125}],pool:[],accounts:[{key:'douyin:example',account_id:'example',name:'样例账号',platform:'douyin',status:{logged_in:null}}],tasks:[{id:'example-session',kind:'login',platform:'douyin',status:'running',stage:'holding',message:'样例：浏览器已打开，等待用户手动登录。',session_open:true},{task_id:'example-publish',kind:'publish',platform:'douyin',account_name:'样例账号',status:'failed',stage:'upload',message:'样例：上传失败，保留实际错误位置。'}],jobs:[{job_id:'example-result',task_type:'video_translate',status:'succeeded',output:{}}]};

export default function BatchTwoDemo(){
  const [snapshot,setSnapshot]=useState(null),[error,setError]=useState(''),[sample,setSample]=useState(false),[busy,setBusy]=useState(false),[detail,setDetail]=useState(null),[result,setResult]=useState(null),[resultError,setResultError]=useState('');
  const inflight=useRef(false);
  const [sampleVideo,setSampleVideo]=useState('');
  const [syncSampleVideo,setSyncSampleVideo]=useState('');
  useEffect(()=>{if(!sample){setSampleVideo('');setSyncSampleVideo('');return;}const objectUrls=[];const abort=new AbortController();Promise.all([resultSampleMedia.translatedVideo.src,'/sample-result.mp4'].map(src=>fetch(src,{signal:abort.signal}).then(response=>{if(!response.ok)throw new Error(`HTTP ${response.status}`);return response.blob();}))).then(blobs=>{if(abort.signal.aborted)return;objectUrls.push(...blobs.map(blob=>URL.createObjectURL(blob)));setSampleVideo(objectUrls[0]);setSyncSampleVideo(objectUrls[1]);}).catch(error=>{if(!abort.signal.aborted)setResultError(`演示素材读取失败：${error.message}`);});return()=>{abort.abort();objectUrls.forEach(url=>URL.revokeObjectURL(url));};},[sample]);
  const refresh=async()=>{if(inflight.current)return;inflight.current=true;try{setSnapshot(await json('/api/component-batch-two'));setError('');}catch(e){setError(e.message);}finally{inflight.current=false;}};
  useEffect(()=>{let alive=true;const tick=async()=>{if(inflight.current)return;inflight.current=true;try{const data=await json('/api/component-batch-two');if(alive){setSnapshot(data);setError('');}}catch(e){if(alive)setError(e.message);}finally{inflight.current=false;}};tick();const timer=setInterval(tick,5000);return()=>{alive=false;clearInterval(timer);};},[]);
  const data=sample?examples:snapshot;
  const job=data?.jobs?.find(item=>item.task_type==='video_translate'&&item.status==='succeeded')||data?.jobs?.[0];
  const session=data?.tasks?.find(task=>['login','session'].includes(task.kind));
  useEffect(()=>{let alive=true;if(sample||!job?.job_id){setResult(null);setResultError('');return()=>{alive=false;};}setResult(null);setResultError('');json(`/api/component-job-result?job_id=${encodeURIComponent(job.job_id)}`).then(value=>{if(alive)setResult(value);}).catch(e=>{if(alive)setResultError(e.message);});return()=>{alive=false;};},[sample,job?.job_id]);
  const act=async(target,payload)=>{setBusy(true);setError('');try{const value=await invoke(target,payload);await refresh();return value;}catch(e){setError(e.message);}finally{setBusy(false);}};
  const callbacks=sample?{}:{onToggle:(source,enabled)=>act('daemons.channel_edit',{channel_id:source.channel_id,values:{enabled}}),onCollect:source=>act('daemons.poll',{channel_id:source.channel_id})};
  return <section id="batch-two" className="batch-two">
    <div className="batch-heading"><div><h3>第二批 · 媒体、采集与发布</h3><p className="muted">真实数据来自各域；无账号、会话或产物时保留空态。样例视图只展示契约，不执行域操作。</p></div><div className="batch-two-actions"><Button onClick={()=>setSample(!sample)}>{sample?'返回实际数据':'查看契约样例'}</Button><Button onClick={refresh}>刷新实际数据</Button></div></div>
    {sample&&<p className="compound-note">当前为明确标注的契约样例，所有域操作关闭。播放器使用本地测试素材。</p>}
    {error&&<p role="alert" className="error-text">{error}</p>}
    {!sample&&snapshot?.errors?.map(item=><p key={item.target} role="status" className="muted">{item.target}：{item.error}</p>)}
    {resultError&&<p role="status" className="muted">任务产物读取失败：{resultError}</p>}
    <div className="batch-two-grid">
      <TaskResultPanel job={job} output={sample?resultSampleOutput:result?.output||job?.output} media={sample?{...resultSampleMedia,translatedVideo:sampleVideo?{...resultSampleMedia.translatedVideo,src:sampleVideo}:undefined,originalVideo:sampleVideo?{...resultSampleMedia.originalVideo,src:sampleVideo}:undefined}:result?.media}/>
      <Panel className="batch-panel"><header><strong>同步媒体播放器</strong></header><SyncedMediaPlayer subtitles={sample?[{src:'/sample-sync.vtt',lang:'zh',label:'测试字幕'}]:[]} video={sample&&syncSampleVideo?{src:syncSampleVideo}:undefined} audioTracks={sample?[{id:'tone',label:'合成测试音',src:'/sample-sync.wav'},{id:'tone2',label:'第二测试音轨',src:'/sample-sync-alt.wav'}]:[]}/></Panel>
      <Panel className="batch-panel"><header><strong>采集源卡片</strong><span className="muted">daemons.channels / sources</span></header><div className="compound-stack">{data?.channels?.map(source=><CollectionSourceCard key={source.channel_id} source={source} {...callbacks} busy={busy}/>)}{data?.sources?.map(source=><CollectionSourceCard key={source.id} source={source} kind="digest" busy={busy} onToggle={sample?undefined:(value,enabled)=>act('daemons.source_edit',{source_id:value.id,patch:{enabled}})}/>)}{!data?.channels?.length&&!data?.sources?.length&&<p className="muted">暂无已登记的采集源。</p>}</div></Panel>
      <Panel className="batch-panel"><header><strong>采集内容卡片</strong><span className="muted">daemons.videos / pool</span></header><div className="compound-stack">{data?.videos?.slice(0,8).map(item=><CollectedItemCard key={item.video_id||item.id||item.url} item={item} onOpenTask={id=>setDetail({job_id:id})}/>)}{data?.pool?.slice(0,8).map(item=><CollectedItemCard key={item.url_hash} item={item} kind="news" busy={busy} onPin={sample?undefined:(value,pinned)=>act('daemons.pool_edit',{url_hash:value.url_hash,action:pinned?'pin':'unpin'})}/>)}{!data?.videos?.length&&!data?.pool?.length&&<p className="muted">暂无采集内容。</p>}</div></Panel>
      <Panel className="batch-panel"><header><strong>发布账号卡片</strong><span className="muted">publishers.accounts</span></header><div className="compound-stack">{data?.accounts?.map(account=><PublishAccountCard key={account.key} account={account} busy={busy} onCheck={sample?undefined:value=>act('publishers.check',{account_key:value.key})} onSession={sample?undefined:value=>act('publishers.session',{account_key:value.key})}/>)}{!data?.accounts?.length&&<p className="muted">暂无实际发布账号。</p>}</div></Panel>
      <LoginSessionPanel task={session} accounts={sample?[]:data?.accounts||[]} busy={busy} error={error} onLogin={sample?undefined:account=>act('publishers.login',{platform:account.platform,account_key:account.key})}/>
      <Panel className="batch-panel"><header><strong>发布任务卡片</strong><span className="muted">publishers.tasks</span></header><div className="compound-stack">{data?.tasks?.filter(task=>task.kind==='publish').map(task=><PublishTaskCard key={task.task_id||task.id} task={task} onOpen={setDetail} busy={busy} onCancel={sample?undefined:value=>act('publishers.publish_cancel',{task_id:value.task_id||value.id})}/>)}{!data?.tasks?.some(task=>task.kind==='publish')&&<p className="muted">暂无实际发布任务。</p>}</div></Panel>
    </div>
    <Drawer open={!!detail} title="域返回记录" onClose={()=>setDetail(null)}><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(detail,null,2)}</pre></Drawer>
  </section>;
}
