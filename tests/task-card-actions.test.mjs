import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/composites/TaskCard.jsx',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react','react-dom']});
const mod={exports:{}};new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports);
const noop=()=>{};
function render(status,extra={}){
  return renderToStaticMarkup(React.createElement(mod.exports.TaskCard,{job:{job_id:'j',title:'Actual video',video_url:'https://example.test/video',status,percent:75,steps:[{status:'succeeded'},{status:'failed'}]},onAction:noop,onOpen:noop,onOpenResult:noop,canDelete:true,...extra}));
}
const footer=html=>html.match(/<footer>([\s\S]*?)<\/footer>/)[1];

test('registered deletion is exposed for non-running states and requires a confirmation explaining its scope',()=>{
  for(const status of ['idle','queued','succeeded','failed','cancelled'])assert.match(footer(render(status)),/>\s*删除<\/button>/,status);
  assert.doesNotMatch(footer(render('running')),/>\s*删除<\/button>/);
  assert.doesNotMatch(footer(render('failed',{canDelete:false})),/>\s*删除<\/button>/);
  assert.doesNotMatch(footer(render('failed',{onAction:undefined})),/>\s*删除<\/button>/);
  const html=render('succeeded');
  assert.match(html,/确认删除/);assert.match(html,/保留媒体文件和执行审计/);assert.match(html,/不会停止发布域的上传或投稿/);
});

test('card progress stays in the status area, while viewing, control and deletion have explicit button groups',()=>{
  const html=footer(render('failed'));
  const [information,actions]=html.split('class="task-card-actions"');
  assert.match(information,/75%/);assert.match(information,/已完成 1 \/ 2/);
  assert.doesNotMatch(actions,/75%|已完成 1 \/ 2/);
  for(const label of ['任务操作','查看任务','控制任务','删除任务'])assert.match(html,new RegExp('aria-label="'+label+'"'));
  assert.match(actions,/源视频/);assert.match(actions,/查看详情/);assert.match(actions,/重试/);assert.match(actions,/>\s*删除<\/button>/);
});

test('task and publishing errors show only the last nonempty diagnostic line',()=>{
  const html=render('failed',{job:{job_id:'j',status:'failed',error:'Traceback task frame\r\n  RuntimeError: final task error\r\n\r\n',publish_error:'Publish diagnostic frame\nValueError: final publish error\n',publish_status:'failed'}});
  assert.match(html,/RuntimeError: final task error/);
  assert.match(html,/ValueError: final publish error/);
  assert.doesNotMatch(html,/Traceback task frame|Publish diagnostic frame/);
  const legacy=render('failed',{job:{job_id:'j',status:'failed',error_msg:'legacy frame\rFinal legacy error\r'}});
  assert.match(legacy,/Final legacy error/);assert.doesNotMatch(legacy,/legacy frame/);
});

test('diagnostic pointer and separator lines do not replace the last readable error line',()=>{
  const html=render('failed',{job:{job_id:'j',status:'failed',error:'earlier frame\n最后一条错误说明\n    ^^^^\n ~~~~~\n ----\n ...\n',publish_error:'previous publish frame\nERROR 404: unavailable\r\n ^~^~\r\n',publish_status:'failed'}});
  assert.match(html,/最后一条错误说明/);assert.match(html,/ERROR 404: unavailable/);
  assert.doesNotMatch(html,/earlier frame|previous publish frame|\^\^\^\^|~~~~~|----/);
  const pointersOnly=render('failed',{job:{job_id:'j',status:'failed',error:' \n ^^^^\n ~~~~\n'}});
  assert.doesNotMatch(pointersOnly,/class="task-card-errors"/);
});

test('a concrete publishing diagnostic replaces the generic needs-human note and preserves a readable tooltip',()=>{
 const html=footer(render('succeeded',{job:{job_id:'j',status:'succeeded',publish_status:'needs_human',publish_error:'earlier traceback\n平台内无法确认上传结果，禁止重复上传'}}));
 assert.match(html,/title="平台内无法确认上传结果，禁止重复上传"/);
 assert.doesNotMatch(html,/当前没有公开解除或常规重试入口|earlier traceback/);
 assert.match(html,/平台内无法确认上传结果，禁止重复上传/);
});

test('domain availability removes channel and all publication details and publication controls',()=>{
 const job={job_id:'j',status:'succeeded',channel_id:'channel-secret',publish_status:'failed',publish_error:'publish-secret',publish_payload:{targets:{douyin:{account:'123',account_key:'douyin:123',status:'failed'}}}};
 const html=render('succeeded',{job,showChannel:false,showPublishing:false,canRepublish:true,canPublishDiscard:true});
 const card=html.match(/<article[\s\S]*?<\/article>/)[0];
 assert.doesNotMatch(card,/频道|channel-secret|douyin|发布|publish-secret/);
 const plain=footer(render('failed',{showPublishing:false}));
 assert.doesNotMatch(plain,/未启用发布|发布目标|发布：/);
});

test('both configured and executed publication target badges link to their corresponding account',()=>{
 const configured=footer(render('queued',{job:{job_id:'j',status:'queued',pipeline_params:{publish_to_platform:true,publish_targets:[{connection_id:'douyin:123'}]}}}));
 assert.match(configured,/href="\/publishers\?account_key=douyin%3A123#publish-account-douyin%3A123"/);
 const executed=footer(render('succeeded',{job:{job_id:'j',status:'succeeded',publish_payload:{targets:{douyin:{account:'123',account_key:'douyin:123',status:'published'}}}}}));
 assert.match(executed,/href="\/publishers\?account_key=douyin%3A123#publish-account-douyin%3A123"/);
});
