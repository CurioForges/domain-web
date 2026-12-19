import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
test('batch two preserves native domain states, media URLs and absent data',async()=>{
  const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/library.js',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react','react-dom'],loader:{'.css':'empty'}});const module={exports:{}};new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);const UI=module.exports;const render=(name,props)=>renderToStaticMarkup(React.createElement(UI[name],props));
  for(const name of ['TaskResultPanel','SyncedMediaPlayer','CollectionSourceCard','CollectedItemCard','PublishAccountCard','LoginSessionPanel','PublishTaskCard'])assert.equal(typeof UI[name],'function');
  const media=render('SyncedMediaPlayer',{video:{src:'/video.mp4'},audioTracks:[{id:'a',src:'/track.wav',label:'配音'}],subtitles:[{src:'/captions.vtt',label:'中文',lang:'zh'}]});assert.match(media,/src="\/video.mp4"/);assert.match(media,/src="\/track.wav"/);assert.match(media,/src="\/captions.vtt"/);assert.match(render('SyncedMediaPlayer',{}),/暂无可播放媒体/);
  const result=render('TaskResultPanel',{job:{job_id:'job1',output:{fake:true,rendered:'[FAKE] 内容'}}});assert.match(result,/无真实成片/);assert.match(result,/\[FAKE\] 内容/);
  const output={generated_title:'完整长标题',generated_short_title:'短标题',generated_description:'第一段\n第二段',generated_tags:['标签一','标签二'],generated_chapters:[{start_second:43,content:'章节内容'}],video_duration_sec:846,source_lang:'en',target_lang:'zh',youtube_channel:'源频道'};
  const originalOutput=JSON.stringify(output);
  const produced=render('TaskResultPanel',{job:{job_id:'job2',status:'succeeded'},output,media:{translatedVideo:{src:'/result.mp4'},covers:[{src:'/cover.png',ratio:'16:9'}],translatedSubtitles:[{src:'/zh.vtt',lang:'zh',label:'译文'},{src:'/en.vtt',lang:'en',label:'原文'}],files:[{field:'subtitle',src:'/zh.vtt',label:'字幕文件'}]}});
  for(const text of ['完整长标题','短标题','第一段','第二段','标签一','标签二','章节内容','0:43','14:06','源频道','原始产出数据','字幕文件'])assert.ok(produced.includes(text),text);
  assert.match(produced,/class="synced-media-player"/);assert.match(produced,/aria-label="产物预览"/);assert.match(produced,/aria-label="跳转到 0:43 章节内容"/);assert.equal(JSON.stringify(output),originalOutput);
  assert.ok(!produced.includes('aria-label="当前字幕"'));
  const noChapters=render('TaskResultPanel',{output:{...output,generated_chapters:[]},media:{translatedVideo:{src:'/result.mp4'},translatedSubtitles:[{src:'/zh.vtt',label:'译文',lang:'zh'}]}});assert.match(noChapters,/aria-label="完整字幕"/);assert.ok(!noChapters.includes('aria-label="章节列表"'));
  const ten=render('TaskResultPanel',{output:{...output,generated_chapters:Array.from({length:10},(_,i)=>({start_second:i*60,content:`第${i+1}章`}))},media:{translatedVideo:{src:'/result.mp4'}}});assert.match(ten,/章节 · 10/);assert.match(ten,/第10章/);
  const source=render('CollectionSourceCard',{source:{channel_id:'UC1',channel_name:'频道',enabled:false,poll_interval:1800},onToggle:()=>{}});assert.match(source,/已停用/);assert.match(source,/1800/);assert.match(source,/启用/);
  const item=render('CollectedItemCard',{item:{title:'采集标题',url:'https://example.com/v',job_id:'job1'},onOpenTask:()=>{}});assert.match(item,/已关联任务/);assert.match(item,/查看任务/);assert.match(item,/href="https:\/\/example.com\/v"/);
  for(const [state,label] of [[null,'状态未知'],[false,'未登录'],[true,'已登录']]){const account=render('PublishAccountCard',{account:{key:'p:a',platform:'p',account_id:'a',status:{logged_in:state},creds:'NEVER_RENDER_SECRET'}});assert.match(account,new RegExp(label));assert.ok(!account.includes('NEVER_RENDER_SECRET'));}
  const task=render('PublishTaskCard',{task:{task_id:'pub1',kind:'publish',platform:'p',status:'interrupted',stage:'upload',message:'实际错误'}});assert.match(task,/已中断/);assert.match(task,/实际错误/);assert.ok(!task.includes('%'));
  const session=render('LoginSessionPanel',{task:{id:'session1',platform:'p',status:'running',message:'等待手动登录'},accounts:[{key:'p:a',platform:'p',account_id:'a'}],onLogin:()=>{}});assert.match(session,/等待手动登录/);assert.match(session,/等待手动登录/);assert.match(session,/在浏览器中登录/);
});
test('batch two can render before the first snapshot without opening a real session',async()=>{
  const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/showcase/BatchTwoDemo.jsx',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react','react-dom'],loader:{'.css':'empty'}});const module={exports:{}};new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);const html=renderToStaticMarkup(React.createElement(module.exports.default));assert.match(html,/选择账号后，发布域会打开浏览器/);assert.match(html,/频道监控/);assert.match(html,/视频发现台账/);assert.doesNotMatch(html,/日报|排产/);
});
