import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const host = '127.0.0.1';
const jobId = '11111111-1111-4111-8111-111111111111';

async function freePort() {
  const listener = net.createServer().listen(0, host);
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  return port;
}

async function startFixture(t, fault = '') {
  const atelierRoot = await mkdtemp(path.join(os.tmpdir(), 'atelier-c4-result-'));
  const port = await freePort();
  const web = spawn(process.execPath, ['--require', './tests/fixtures/component-job-result-sdk.cjs', 'server.mjs'], {
    cwd: root,
    env: { ...process.env, ATELIER_ROOT: atelierRoot, ATELIER_WEB_HOST: host, ATELIER_WEB_PORT: String(port), JOB_RESULT_FAULT: fault },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(web, 'close');
  t.after(async () => {
    web.kill();
    await closed;
    await rm(atelierRoot, { recursive: true, force: true });
  });
  let output = '';
  web.stdout.on('data', chunk => { output += chunk; });
  web.stderr.on('data', chunk => { output += chunk; });
  const base = `http://${host}:${port}`;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && web.exitCode === null) {
    if (output.includes(`web 域已监听内部端点 ${base}`)) return base;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail(`Web fixture did not start.\n${output}`);
}

test('component job result maps C4 object references into playable media', { timeout: 15000 }, async t => {
  const base = await startFixture(t);
  const response = await fetch(`${base}/api/component-job-result?job_id=${jobId}`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.summary_available, true);
  assert.match(data.media.translatedVideo.src, /field=final_video/);
  assert.match(data.media.translatedVideo.poster, /field=cover_image/);
  assert.match(data.media.originalVideo.src, /field=orig_video/);
  assert.equal(data.media.covers.length, 5);
  assert.equal(data.media.translatedSubtitles.length, 2);
  assert.equal(data.media.originalSubtitles.length, 2);
  assert.deepEqual(data.media.translatedSubtitles.map(track => track.lang), ['zh', 'en']);
  assert.equal(data.media.files.length, 5);
  assert.equal(data.media.waveformTracks.length, 2);
  assert.equal(data.media.translatedSubtitles.some(track => track.label === undefined), false);

  const range = await fetch(base + data.media.translatedVideo.src, { headers: { Range: 'bytes=0-15' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-type'), 'video/mp4');
  const subtitle = await fetch(base + data.media.translatedSubtitles[0].src);
  assert.equal(subtitle.status, 200);
  assert.match(await subtitle.text(), /^WEBVTT\n/);
});

test('component job result tolerates a missing C4 object without dropping other media', { timeout: 15000 }, async t => {
  const base = await startFixture(t, 'orig_video');
  const response = await fetch(`${base}/api/component-job-result?job_id=${jobId}`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.media.originalVideo, undefined);
  assert.match(data.media.translatedVideo.src, /field=final_video/);
  assert.equal(data.media.covers.length, 5);
  assert.equal(data.media.translatedSubtitles.length, 2);
  assert.equal(data.media.originalSubtitles.length, 2);
  assert.equal(data.media.waveformTracks.length, 2);
});

test('task list exposes existing cover references without per-job or object RPCs', { timeout: 15000 }, async t => {
  const base = await startFixture(t, 'list_no_reads');
  const response = await fetch(base + '/api/component-data');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.jobs.length, 1);
  assert.match(data.jobs[0].thumbnail, /field=cover_image/);
});
test('single task card and detail use the selected job without the full list', { timeout: 15000 }, async t => {
  const base = await startFixture(t);
  for (const endpoint of ['component-job-card','component-job-detail']) {
    const response = await fetch(base + '/api/' + endpoint + '?job_id=' + jobId);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.job.job_id, jobId);
    assert.match(data.job.thumbnail, /field=cover_image/);
    assert.equal(data.jobs, undefined);
    if (endpoint.endsWith('detail')) assert.deepEqual(data.inspection,{runs:[],checkpoints:[]});
  }
});
