import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=fileURLToPath(new URL('../src/',import.meta.url));
async function sourceFiles(directory) {
  const entries=await readdir(directory,{withFileTypes:true});
  const nested=await Promise.all(entries.map(entry=>entry.isDirectory()?sourceFiles(path.join(directory,entry.name)):/\.jsx$/.test(entry.name)?[path.join(directory,entry.name)]:[]));
  return nested.flat();
}

test('formal pages and shared composites use library primitives for form controls and buttons',async()=>{
  const files=(await Promise.all(['pages/home','composites','shell','assets'].map(directory=>sourceFiles(path.join(root,directory))))).flat();
  const violations=(await Promise.all(files.map(async file=>{
    const source=await readFile(file,'utf8');
    return source.split('\n').flatMap((line,index)=>/<(?:input|select|textarea|button)\b/.test(line)?[`${path.relative(root,file)}:${index+1}`]:[]);
  }))).flat();
  assert.deepEqual(violations,[],'Native controls belong in src/ui; use the public primitives in formal pages and composites.');
});
