import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
test('batch one renders scheduler, task and publishers contracts without invented readiness',async()=>{
  const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/library.js',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react','react-dom'],loader:{'.css':'empty'}});const module={exports:{}};new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);const UI=module.exports;
  for(const name of ['TaskCard','PipelineSteps','SpecForm','PublishTargetPicker','TaskCreatePanel'])assert.equal(typeof UI[name],'function');
  const render=(name,props)=>renderToStaticMarkup(React.createElement(UI[name],props));
  const job={job_id:'actual-shape-id',status:'failed',task_type:'video_translate',attempt:1,params:{text:'真实结构'},percent:50,started_at:100,ended_at:102.5,error:'引擎退出'};
  const card=render('TaskCard',{job,onAction:()=>{}});assert.match(card,/50%/);assert.match(card,/2.50 秒/);assert.match(card,/重试/);assert.match(card,/引擎退出/);assert.ok(!/<button[^>]*>\s*取消<\/button>/.test(card.replace(/<dialog[\s\S]*?<\/dialog>/g,'')),'失败任务的动作区不该出现取消');
  const covered=render('TaskCard',{job,media:{title:'采集视频标题',thumbnail:'/media/actual-cover.jpg',duration:125,channel_name:'实际频道'}});assert.match(covered,/src="\/media\/actual-cover.jpg"/);assert.match(covered,/采集视频标题/);assert.match(covered,/实际频道/);assert.match(covered,/2:05.00/);assert.match(covered,/任务 ID/);assert.match(render('TaskCard',{job}),/暂无视频封面/);
  const definition={id:'video_translate',label:'管线',steps:[{id:'prepare',label:'准备',engine:'WhisperEngine'},{id:'analyze',label:'分析'}]};
  const steps=render('PipelineSteps',{definition,run:{attempt:2,status:'running',steps:[{id:'prepare',status:'cached',duration_ms:7,message_id:'msg_123'}]},checkpoints:[{step_name:'prepare'}]});for(const word of ['复用检查点','7 ms','有检查点','待执行','msg_123'])assert.ok(steps.includes(word));
  const fields=render('SpecForm',{fields:[{name:'delay_ms',label:'延迟',type:'integer',min:50,max:5000},{name:'enabled',type:'boolean',label:'启用'}],value:{delay_ms:100,enabled:false},onChange:()=>{}});assert.match(fields,/min="50"/);assert.match(fields,/value="100"/);assert.ok(!fields.includes('checked=""'));
  const targets=render('PublishTargetPicker',{accounts:[{key:'douyin:user',account_id:'user',platform:'douyin',name:'账号',status:{logged_in:true}}],value:[{connection_id:'douyin:user',visibility:'private',declaration:''}],onChange:()=>{}});assert.match(targets,/已登录/);assert.match(targets,/<option value="" selected="">无声明/);assert.match(render('PublishTargetPicker',{}),/暂无发布账号/);
  const creation=render('TaskCreatePanel',{pipelines:[{id:'video_translate',label:'真实目录',defaults:{text:'默认参数'}}],onSubmit:()=>{}});assert.match(creation,/未提供 fields/);assert.match(creation,/默认参数/);assert.match(render('TaskCreatePanel',{pipelines:[]}),/正在读取管线状态/);
  const nativeCreation=render('TaskCreatePanel',{pipelines:[{id:'video_translate',create_spec:[{name:'video_url',label:'视频源',type:'text',required:true},{name:'cover_generate',label:'封面产出',type:'bool',default:true}]}],onSubmit:()=>{}});
  assert.match(nativeCreation,/视频源/);assert.match(nativeCreation,/封面产出/);assert.match(nativeCreation,/checked=""/);assert.ok(!nativeCreation.includes('原始管线参数'));
  const details=render('TaskDetailsDrawer',{open:false,job:{...job,attempt:2,output:{fake:true,rendered:'实际返回内容'}},definition,inspection:{runs:[{attempt:1,status:'failed',steps:[]},{attempt:2,status:'succeeded',steps:[],output:{fake:true,rendered:'实际返回内容'}}],checkpoints:[{step_name:'prepare',outputs:{output:{text:'步骤产物'}}}]}});for(const text of ['管线步骤','产物与执行结果','实际返回内容','步骤产物','跨重试复用','不是生成的视频或音频','查看执行次数'])assert.ok(details.includes(text),text);
});

test('batch showcase renders safely before the first domain snapshot',async()=>{
  const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/showcase/BatchOneDemo.jsx',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react','react-dom'],loader:{'.css':'empty'}});const module={exports:{}};new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
  const markup=renderToStaticMarkup(React.createElement(module.exports.default));assert.match(markup,/第一批/);assert.match(markup,/正在读取管线状态/);
});
