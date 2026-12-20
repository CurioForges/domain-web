import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../', import.meta.url));
const host = '127.0.0.1';

async function startFixture(t) {
  const listener = net.createServer().listen(0, host);
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));

  const web = spawn(process.execPath, ['--require', './tests/fixtures/task-create-sdk.cjs', 'server.mjs'], {
    cwd: root,
    env: { ...process.env, ATELIER_ROOT: root, ATELIER_WEB_HOST: host, ATELIER_WEB_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(web, 'close');
  t.after(async () => {
    web.kill();
    await closed;
  });
  let output = '';
  web.stdout.on('data', chunk => { output += chunk; });
  web.stderr.on('data', chunk => { output += chunk; });
  const base = 'http://' + host + ':' + port;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && web.exitCode === null) {
    if (output.includes('web 域已监听内部端点 ' + base)) return base;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail('Web fixture did not start.\n' + output);
}

// Run after npm run build, with Chromium from playwright-core install or ATELIER_TEST_CHROMIUM.
test('public task creation probes local files through C4 and preserves URL and channel handling', { timeout: 35000 }, async t => {
  const base = await startFixture(t);
  const browser = await chromium.launch({ executablePath: process.env.ATELIER_TEST_CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const imports = [];
  const probes = [];
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname === '/api/task-source/import') imports.push(request);
    if (pathname === '/api/handler-call' && request.postDataJSON().target === 'engines.probe_source') {
      probes.push(request.postDataJSON().data.source);
    }
  });

  const cases = [
    { name: 'discovered video', title: 'Discovered video', url: 'https://fixture.invalid/discovered', channelId: 'video-owner' },
    { name: 'wrapped discovered video', title: 'Wrapped video', url: 'https://fixture.invalid/wrapped', channelId: 'wrapped-owner' },
    { name: 'replaced source', title: 'Discovered video', url: 'https://fixture.invalid/replacement', edit: true },
    { name: 'manual URL on a URL-only pipeline', url: 'https://fixture.invalid/manual', edit: true },
    { name: 'manual URL on a file-capable pipeline', url: 'https://fixture.invalid/manual', edit: true, fileCapable: true },
    { name: 'selected file is imported once, re-probed and reused for submission', local: true, fileCapable: true },
  ];

  for (const { name, title, url, channelId, edit, local, fileCapable } of cases) {
    await t.test(name, async () => {
      const entry = await page.goto(base + (title ? '/monitor' : '/jobs'));
      assert.equal(entry.status(), 200);
      if (title) {
        await page.getByRole('button', { name: /查看视频/ }).click();
        const videos = page.getByRole('region', { name: 'Fixture channel发现的视频' });
        await videos.getByRole('article').filter({ hasText: title }).getByRole('button', { name: '创建任务' }).click();
      } else {
        await page.getByRole('button', { name: '新建任务', exact: true }).click();
      }

      const dialog = page.getByRole('dialog', { name: title ? '创建视频任务' : '新建任务' });
      const input = dialog.getByRole('textbox', { name: '视频源' });
      await input.waitFor();
      assert.equal(await dialog.locator('input[type=file]').count(), 0);
      const fileInput = dialog.getByLabel('本地视频', { exact: true });
      if (fileCapable) {
        await dialog.getByRole('combobox', { name: '管线' }).click();
        await page.getByRole('option', { name: '链接或本地视频' }).click();
        await fileInput.waitFor({ state: 'attached' });
      }
      const firstProbe = probes.length;
      let sourceFile;
      if (local) {
        const [imported] = await Promise.all([
          page.waitForResponse(response => new URL(response.url()).pathname === '/api/task-source/import'),
          fileInput.setInputFiles('public/sample-result.mp4'),
        ]);
        assert.equal(imported.status(), 201);
        const recheck = dialog.getByRole('button', { name: '重新验证' });
        await recheck.waitFor();
        sourceFile = probes[firstProbe];
        assert.equal(sourceFile.owner, 'web');
        assert.match(sourceFile.virtual_path, /\/sample-result\.mp4$/);
        await recheck.click();
        assert.equal(await input.inputValue(), '');
      } else {
        if (edit) await input.fill(url);
        assert.equal(await input.inputValue(), url);
      }
      await dialog.getByText('视频源已验证', { exact: false }).waitFor();
      const [response] = await Promise.all([
        page.waitForResponse(candidate => new URL(candidate.url()).pathname === '/api/command'),
        dialog.getByRole('button', { name: '创建并排队' }).click(),
      ]);

      assert.equal(response.status(), 200, await response.text());
      const data = {
        ...(local ? { source_file: sourceFile, title: 'sample-result.mp4', source_duration_sec: 12 } : { video_url: url + '?canonical=1' }),
        target_lang: 'zh',
        priority: 5,
        task_type: fileCapable ? 'video_with_file' : 'video_translate',
        pipeline_params: { singing_detect: true, ...(channelId ? { channel_id: channelId } : {}) },
      };
      assert.deepEqual(response.request().postDataJSON(), { operation: 'submit', ...data });
      const job = await response.json();
      assert.deepEqual(job.submission, { target: 'scheduler.submit', type: 'Durable', params: {}, data });
      assert.deepEqual(probes.slice(firstProbe), local ? [sourceFile, sourceFile] : [url]);
      assert.equal(imports.length, local ? 1 : 0);
      if (local) {
        assert.equal(job.video_url, '');
        assert.deepEqual(job.source_file, sourceFile);
        await page.goto(base + '/jobs');
        const card = page.getByRole('article').filter({ hasText: 'sample-result.mp4' });
        await card.waitFor();
        assert.equal(await card.getByRole('link', { name: /源视频/ }).count(), 0);
        const [retried] = await Promise.all([
          page.waitForResponse(candidate => new URL(candidate.url()).pathname === '/api/command'),
          card.getByRole('button', { name: '重试', exact: true }).click(),
        ]);
        assert.deepEqual(retried.request().postDataJSON(), { operation: 'retry', job_id: job.job_id });
        assert.equal(retried.status(), 200);
        assert.deepEqual((await retried.json()).source_file, sourceFile);
        assert.equal(imports.length, 1);
      }
    });
  }
});
