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

  const cases = [
    { name: 'discovered video', title: 'Discovered video', url: 'https://fixture.invalid/discovered', channelId: 'video-owner' },
    { name: 'wrapped discovered video', title: 'Wrapped video', url: 'https://fixture.invalid/wrapped', channelId: 'wrapped-owner' },
    { name: 'replaced source', title: 'Discovered video', url: 'https://fixture.invalid/replacement', edit: true },
    { name: 'manual URL', url: 'https://fixture.invalid/manual', edit: true },
    { name: 'server-local file', url: 'public/sample-result.mp4', edit: true, local: true },
  ];

  for (const { name, title, url, channelId, edit, local } of cases) {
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
      if (edit) await input.fill(url);
      assert.equal(await input.inputValue(), url);
      await dialog.getByText('视频源已验证', { exact: false }).waitFor();
      const [response] = await Promise.all([
        page.waitForResponse(candidate => new URL(candidate.url()).pathname === '/api/command'),
        dialog.getByRole('button', { name: '创建并排队' }).click(),
      ]);

      assert.equal(response.status(), 200, await response.text());
      const data = {
        video_url: local ? url : url + '?canonical=1',
        ...(local ? { title: 'sample-result.mp4', source_duration_sec: 12 } : {}),
        target_lang: 'zh',
        priority: 5,
        task_type: 'video_translate',
        pipeline_params: { singing_detect: true, ...(channelId ? { channel_id: channelId } : {}) },
      };
      assert.deepEqual(response.request().postDataJSON(), { operation: 'submit', ...data });
      assert.deepEqual((await response.json()).submission, { target: 'scheduler.submit', type: 'Durable', params: {}, data });
    });
  }
});
