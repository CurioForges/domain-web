const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');

const fixtureUrl = pathToFileURL(__filename).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './native-client.mjs') return { url: fixtureUrl, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const domainIds = process.env.ATELIER_TEST_WITHOUT_DAEMONS === '1'
  ? ['web', 'scheduler', 'pipelines', 'engines']
  : ['web', 'daemons', 'scheduler', 'pipelines', 'engines'];
const domains = domainIds.map((domain_id, index) => ({
  domain_id, status: 'active', instance_id: String(index + 1), routes: [],
}));
const channel = { channel_id: 'listed-channel', channel_name: 'Fixture channel', enabled: true };
const videos = [
  { video_id: 'discovered', title: 'Discovered video', url: 'https://fixture.invalid/discovered', channel_id: 'video-owner' },
  { data: { video_id: 'wrapped', title: 'Wrapped video', url: 'https://fixture.invalid/wrapped', channel_id: 'wrapped-owner' } },
];

exports.AtelierDomain = class {
  logger = { info: console.log };
  handlers = new Map();
  receipts = new Map();
  sequence = 0;
  archivedSources = [];
  localProbes = 0;

  handler(name, callback) { this.handlers.set(name, callback); }
  onObservation(callback) {
    this.reportDomains = () => callback({
      message_type: 'DomainStateSnapshot', details: { stream_id: 'fixture', revision: 1, domains },
    });
  }
  onLog() {}
  onNotify() {}
  onReceipt() {}
  onTelemetry() {}
  subscribeLogs() {}
  subscribeNotify() {}
  subscribeTelemetry() {}
  queryRuntime() { return { domains }; }
  queryHandlers() { return { routes: [], handlers: [] }; }
  storageQuery() { return []; }

  async newStagingFile() {
    const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'atelier-upload-test-'));
    return path.join(dir,'fixture.part');
  }
  async putObject(virtual_path, staging) {
    assert.match(virtual_path, /^task-sources\/[\da-f-]+\/sample-result\.mp4$/);
    assert.deepEqual(await fs.promises.readFile(staging), await fs.promises.readFile('public/sample-result.mp4'));
    await fs.promises.unlink(staging);
    await fs.promises.rmdir(path.dirname(staging));
    const source={owner:'web',virtual_path};this.archivedSources.push(source);return source;
  }

  subscribeObserver() {
    this.reportDomains();
    this.handlers.get('pipeline_registry_update')({
      data: {
        owner_epoch: domains.find(domain => domain.domain_id === 'pipelines').instance_id,
        revision: 1,
        pipelines: [{
          id: 'video_translate',
          create_spec: [{ name: 'video_url', label: '视频源', required: true },
            { name: 'singing_detect', type: 'boolean', default: true }],
        }, {
          id: 'video_with_file',
          label: '链接或本地视频',
          create_spec: [{ name: 'video_url', type: 'text', label: '视频源', required: false },
            { name: 'source_file', type: 'file', label: '本地视频', required: false },
            { name: 'singing_detect', type: 'boolean', default: true }],
        }],
      },
    });
  }

  async runAsync({ onStart }) { await onStart(); }

  async request(target,type,params,data) {
    if(target==='scheduler.submit'||target==='scheduler.retry'){const id=await this.send(target,type,params,data);const receipt=this.receipts.get(id);this.receipts.delete(id);return {...receipt,message_id:id};}
    switch (target) {
      case 'daemons.channels': return { data: [channel] };
      case 'daemons.videos': return { data: videos };
      case 'scheduler.list': return { data: { jobs: this.localJob ? [this.localJob] : [] } };
      default: throw new Error('Unexpected fixture read: ' + target);
    }
  }

  async send(target, type, params, data) {
    let result;
    switch (target) {
      case 'scheduler.ping':
        result = { ready: true };
        break;
      case 'scheduler.stats':
        result = {
          total: 4, concurrency: 1, success_rate: 1,
          by_status: { succeeded: 4, failed: 0, cancelled: 0, running: 0, queued: 0, idle: 0 },
          running_jobs: [],
        };
        break;
      case 'scheduler.trends':
        result = { buckets: [] };
        break;
      case 'scheduler.breakdown':
        result = data?.group_by === 'channel_id'
          ? { group_by: 'channel_id', groups: [
            { value: channel.channel_id, total: 2, by_status: { succeeded: 2, failed: 0 }, success_rate: 1, successful_video_duration_sec: 120 },
            { value: 'UC-unlisted', total: 1, by_status: { succeeded: 1, failed: 0 }, success_rate: 1, successful_video_duration_sec: 30 },
            { value: '', total: 1, by_status: { succeeded: 1, failed: 0 }, success_rate: 1, successful_video_duration_sec: 15 },
          ] }
          : { group_by: 'task_type', groups: [{ value: 'video_translate', total: 4, by_status: { succeeded: 4, failed: 0 }, success_rate: 1, successful_video_duration_sec: 165 }] };
        break;
      case 'scheduler.publish_stats':
        result = { jobs: {}, targets: {}, jobs_without_resolved_targets: 0 };
        break;
      case 'daemons.channels':
        result = [channel];
        break;
      case 'daemons.videos':
        assert.deepEqual(data, { channel_id: channel.channel_id });
        result = videos;
        break;
      case 'engines.probe_source':
        assert.equal(type, 'Ephemeral');
        assert.deepEqual(params, {});
        if (typeof data.source === 'string') {
          assert.match(data.source, /^https:\/\/fixture\.invalid\//);
          result = { ok: true, kind: 'remote', source: data.source + '?canonical=1' };
        } else {
          assert.equal(this.archivedSources.length, 1);
          assert.deepEqual(data, { source: this.archivedSources[0] });
          this.localProbes++;
          result = this.localProbes === 1
            ? { ok: false, kind: 'local', source: data.source, error: { code: 'CANCELLED', message: '探测已取消' } }
            : { ok: true, kind: 'local', source: data.source, title: 'sample-result.mp4', duration: 12 };
        }
        break;
      case 'scheduler.submit':
        // Echo the data actually handed to the transport. There is no scheduler behind the fixture.
        result = { job_id: 'd49ab825-803a-4ac4-8719-77aa0911e9a2', status: 'queued', submission: { target, type, params, data } };
        if (data.source_file) {
          assert.equal(this.archivedSources.length, 1);
          assert.equal(this.localProbes, 2);
          assert.deepEqual(data.source_file, this.archivedSources[0]);
          assert.equal(data.video_url, undefined);
          result = { ...result, source_file: data.source_file, video_url: '' };
          this.localJob = { job_id: result.job_id, status: 'failed', task_type: data.task_type, source_file: result.source_file, video_url: '' };
        }
        break;
      case 'scheduler.retry':
        assert.deepEqual(data, { job_id: this.localJob.job_id });
        assert.deepEqual(this.localJob.source_file, this.archivedSources[0]);
        this.localJob.status = 'queued';
        result = this.localJob;
        break;
      default: throw new Error('Unexpected fixture message: ' + target);
    }
    const id = 'msg_fixture_' + ++this.sequence;
    this.receipts.set(id, { status: 'completed', data: result });
    return id;
  }

  beginRequest(...args) {
    const operation_id=String(++this.sequence);
    const result=Promise.resolve(this.send(...args)).then(id=>{const receipt=this.receipts.get(id);this.receipts.delete(id);return {...receipt,message_id:id};});
    return {operation_id,result};
  }
};
