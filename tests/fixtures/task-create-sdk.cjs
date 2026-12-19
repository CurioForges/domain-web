const assert = require('node:assert/strict');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');

const fixtureUrl = pathToFileURL(__filename).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'atelier-sdk') return { url: fixtureUrl, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const domains = ['web', 'daemons', 'scheduler', 'pipelines', 'engines'].map((domain_id, index) => ({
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
        }],
      },
    });
  }

  async runAsync({ onStart }) { await onStart(); }

  async request(target) {
    switch (target) {
      case 'daemons.channels': return { data: [channel] };
      case 'daemons.videos': return { data: videos };
      case 'scheduler.list': return { data: { jobs: [] } };
      default: throw new Error('Unexpected fixture read: ' + target);
    }
  }

  async send(target, type, params, data) {
    let result;
    switch (target) {
      case 'daemons.channels':
        result = [channel];
        break;
      case 'daemons.videos':
        assert.deepEqual(data, { channel_id: channel.channel_id });
        result = videos;
        break;
      case 'engines.probe_source':
        result = { ok: true, kind: 'remote', source: data.source + '?canonical=1' };
        break;
      case 'scheduler.submit':
        // Echo the data actually handed to the transport. There is no scheduler behind the fixture.
        result = { job_id: 'fixture-job', status: 'queued', submission: { target, type, params, data } };
        break;
      default: throw new Error('Unexpected fixture message: ' + target);
    }
    const id = 'msg_fixture_' + ++this.sequence;
    this.receipts.set(id, { status: 'completed', data: result });
    return id;
  }

  waitResult(id) { return this.receipts.get(id); }
  forgetResult(id) { return this.receipts.delete(id); }
};
