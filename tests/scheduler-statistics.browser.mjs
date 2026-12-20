import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../', import.meta.url));
const host = '127.0.0.1';

async function startFixture(t, extraEnv = {}) {
  const listener = net.createServer().listen(0, host);
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));

  const web = spawn(process.execPath, ['--require', './tests/fixtures/task-create-sdk.cjs', 'server.mjs'], {
    cwd: root,
    env: { ...process.env, ...extraEnv, ATELIER_ROOT: root, ATELIER_WEB_HOST: host, ATELIER_WEB_PORT: String(port) },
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
test('channel breakdown maps ids to daemons.channels names and keeps raw id fallback', { timeout: 35000 }, async t => {
  const base = await startFixture(t);
  const browser = await chromium.launch({ executablePath: process.env.ATELIER_TEST_CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());

  const entry = await page.goto(base + '/');
  assert.equal(entry.status(), 200);
  await page.getByRole('heading', { name: '任务分组' }).waitFor();
  assert.equal((await page.getByLabel('任务统计分组方式').innerText()).trim(), '按频道');
  await page.getByLabel('任务统计分组方式').click();
  await page.getByRole('option', { name: '按频道' }).click();

  const names = page.locator('.scheduler-stat-breakdown-name strong');
  await page.getByText('Fixture channel', { exact: true }).waitFor();
  assert.deepEqual(await names.allTextContents(), ['Fixture channel', 'UC-unlisted', '未分类']);
  assert.equal(await names.first().locator('..').getAttribute('title'), 'Fixture channel · listed-channel');
  assert.equal(await page.getByText('未分类', { exact: true }).count(), 1);
});

test('without a monitor domain the default breakdown stays task type', { timeout: 35000 }, async t => {
  const base = await startFixture(t, { ATELIER_TEST_WITHOUT_DAEMONS: '1' });
  const browser = await chromium.launch({ executablePath: process.env.ATELIER_TEST_CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());

  await page.goto(base + '/');
  await page.getByRole('heading', { name: '任务分组' }).waitFor();
  await page.getByLabel('任务统计分组方式').filter({ hasText: '按任务类型' }).waitFor();
});
