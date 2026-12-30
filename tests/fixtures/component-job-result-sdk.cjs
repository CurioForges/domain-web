const fs = require('node:fs');
const path = require('node:path');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');

const fixtureUrl = pathToFileURL(__filename).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'atelier-sdk') return { url: fixtureUrl, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const root = process.env.ATELIER_ROOT;
if (!root) throw new Error('ATELIER_ROOT is required');
const pipelinesRoot = path.join(root, 'data', 'pipelines');
const jobId = '11111111-1111-4111-8111-111111111111';
const fields = [
  ['final_video', 'final.mp4', 'video/mp4'],
  ['orig_video', 'original.mp4', 'video/mp4'],
  ['cover_image', 'cover.jpg', 'image/jpeg'],
  ['cover_image_4_3', 'cover_4_3.jpg', 'image/jpeg'],
  ['cover_image_1_1', 'cover_1_1.jpg', 'image/jpeg'],
  ['cover_image_3_4', 'cover_3_4.jpg', 'image/jpeg'],
  ['orig_cover', 'original_cover.jpg', 'image/jpeg'],
  ['target_subtitle', 'target.srt', 'application/x-subrip'],
  ['source_subtitle', 'source.srt', 'application/x-subrip'],
  ['orig_target_subtitle', 'target_orig.srt', 'application/x-subrip'],
  ['orig_source_subtitle', 'source_orig.srt', 'application/x-subrip'],
  ['energy', 'energy.json', 'application/json'],
];
const objects = {};
for (const [field, name, fileType] of fields) {
  const file = path.join(pipelinesRoot, 'objects', field, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (field === 'energy') fs.writeFileSync(file, JSON.stringify({ duration: 4, tracks: { dub: [-24, -12], accomp: [-18, -9] } }));
  else if (field.endsWith('_subtitle')) fs.writeFileSync(file, '1\n00:00:00,000 --> 00:00:01,000\nhello\n');
  else fs.writeFileSync(file, Buffer.alloc(64, 7));
  objects[field] = {
    field, owner: 'pipelines', virtual_path: `jobs/${jobId}/${field}/${name}`,
    physical_path: file, name, file_type: fileType, size: fs.statSync(file).size,
  };
}
const output = {
  generated_title: 'C4 任务结果回归测试',
  generated_short_title: 'C4 结果测试',
  generated_description: '用于验证 Web 能从 C4 文件对象构造任务产出媒体。',
  generated_tags: ['C4', '回归测试'],
  generated_chapters: [{ start_second: 0, content: '测试章节' }],
  source_lang: 'en',
  target_lang: 'zh',
  video_duration_sec: 4,
  objects,
  ...Object.fromEntries(Object.entries(objects).map(([field, value]) => [
    field, { owner: value.owner, virtual_path: value.virtual_path },
  ])),
};
const job = { job_id: jobId, task_type: 'video_translate', status: 'succeeded', output: { objects, video_duration_sec: 4 } };
const missingField = process.env.JOB_RESULT_FAULT || '';

exports.AtelierDomain = class {
  logger = { info: message => console.log(message), warn() {}, error() {} };
  handlers = new Map();

  handler(name, callback) { this.handlers.set(name, callback); }
  onObservation() {}
  onLog() {}
  onNotify() {}
  onReceipt() {}
  onTelemetry() {}
  enableFileInterception() {}
  subscribeObserver() {}
  subscribeLogs() {}
  subscribeTelemetry() {}
  subscribeNotify() {}

  async runAsync({ onStart }) { await onStart(); }

  async request(target, type, params, data) {
    if (target === 'scheduler.list') return { data: { jobs: [job] } };
    if (target === 'daemons.videos') return { data: [] };
    if (target === 'pipelines.inspect') return { data: { runs: [], checkpoints: [] } };
    if (target === 'scheduler.get' && data.job_id === jobId) {
      if (missingField === 'list_no_reads') throw new Error('list must not query scheduler.get');
      return { data: job };
    }
    throw new Error('Unexpected fixture read: ' + target);
  }

  async storageQuery(query) {
    if (query.category === 'pipelines_job_summaries') {
      return { data: { items: [{ data: { outputs: output } }] } };
    }
    return { data: { items: [] } };
  }

  async getObject(virtualPath) {
    if (missingField === 'list_no_reads') throw new Error('list must not resolve objects');
    const value = Object.values(objects).find(item => item.virtual_path === virtualPath);
    if (!value || value.field === missingField) throw Object.assign(new Error('fixture object unavailable'), { status: 404 });
    return value;
  }
};
