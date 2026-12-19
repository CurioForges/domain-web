import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/composites/PublishRetryAction.jsx',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react','react-dom']});
const mod={exports:{}};
new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports);
const render=(task,busy=false)=>renderToStaticMarkup(React.createElement(mod.exports.PublishRetryAction,{task,busy,onRetry:()=>{throw Error('SSR must not execute retry');}}));
test('retry requires explicit publisher eligibility, not an inferred failed state',()=>{
 assert.equal(render({kind:'publish',status:'failed'}),'');
 assert.equal(render({kind:'login',retry:{allowed:true}}),'');
 assert.doesNotMatch(render({kind:'publish',retry:{allowed:true}}),/disabled/);
 assert.match(render({kind:'publish',retry:{allowed:true}},true),/disabled/);
});
test('unverified terminal tasks keep the retry button available for a confirmation dialog',()=>{
 const html=render({kind:'publish',status:'failed',retry:{allowed:false,reason:'SUBMISSION_STATE_UNVERIFIED'}});
 assert.doesNotMatch(html,/disabled/);
 assert.match(html,/SUBMISSION_STATE_UNVERIFIED/);
});
test('active or already-successful tasks do not offer retry',()=>{
 assert.equal(render({kind:'publish',status:'succeeded',retry:{allowed:false,reason:'ALREADY_SUCCEEDED'}}),'');
 assert.equal(render({kind:'publish',status:'running',retry:{allowed:false,reason:'TASK_ACTIVE'}}),'');
});
