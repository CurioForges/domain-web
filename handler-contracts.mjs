const string = { type: 'string' };
const boolean = { type: 'boolean' };
const number = { type: 'number' };
const count = { type: 'integer', minimum: 0 };
const positive = { type: 'integer', minimum: 1 };
const nullableString = { type: ['string', 'null'] };
const map = { type: 'object' };
const empty = { const: {} };
const array = items => ({ type: 'array', items });
const object = (properties, required = Object.keys(properties)) => ({
  type: 'object', properties, required, additionalProperties: false,
});

function contract(purpose, messageTypes, dataSchema, resultSchema, data, result) {
  return {
    purpose,
    version: 1,
    messages: messageTypes.map(message_type => ({
      message_type,
      params_schema: empty,
      data_schema: dataSchema,
      result_schema: resultSchema,
      example: { params: {}, data, result },
    })),
  };
}

const field = object({
  name: string, label: string, help: string, nullable: boolean, secret: boolean, hidden: boolean,
  type: { enum: ['string', 'password', 'url', 'textarea', 'boolean', 'integer', 'number', 'string_list', 'json'] },
  // The field type and option definitions govern the value when it is applied.
  default: { type: ['string', 'boolean', 'number', 'array', 'object', 'null'] },
  options: array({ type: ['object', 'string', 'number', 'boolean'] }),
  options_ref: string, min: number, max: number,
}, ['name', 'type']);
const sectionId = { type: 'string', pattern: '^[a-zA-Z0-9_-]+$' };
const section = object({ id: sectionId, label: string, description: string, fields: array(field) }, ['id', 'fields']);
const location = object({
  domain: { const: 'web' }, category: { const: 'web_settings_values' }, record_id: string,
});
const stage = { enum: ['idle', 'pending', 'building', 'done', 'failed'] };
const strings = array(string);
const pipeline = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', minLength: 1 }, label: string, target: string,
    required_engines: strings, defaults: map, create_spec: array(map) },
};

export const webContracts = {
  ping: contract('查询 Web 域状态；ComponentProbe 记录内核消息探针日志。', ['Ephemeral', 'Volatile', 'ComponentProbe'],
    empty, { const: { ok: true, domain: 'web', library: 'atelier-ui' } },
    {}, { ok: true, domain: 'web', library: 'atelier-ui' }),
  event: contract('将业务事件转发给订阅 business 的浏览器连接。', ['Ephemeral'],
    { type: 'object', anyOf: [
      { required: ['event'], properties: { event: { type: 'string', minLength: 1 }, key: string, change: string } },
      { required: ['type'], properties: { type: { type: 'string', minLength: 1 }, topic: string, job_id: string } },
    ] },
    object({ delivered: count }),
    { event: 'publishers.account.changed', key: 'example:demo', change: 'updated' }, { delivered: 0 }),
  settings_register: contract('保存源域的设置区声明与首次初始化值。', ['Durable'],
    object({ sections: array(section), initial_values: { type: 'object', additionalProperties: map } }, ['sections']),
    object({ registered: array(sectionId), locations: { type: 'object', additionalProperties: location } }),
    { sections: [{ id: 'demo', fields: [{ name: 'enabled', type: 'boolean', default: false }] }] },
    { registered: ['demo'], locations: { demo: { domain: 'web', category: 'web_settings_values', record_id: 'fixture.demo' } } }),
  settings_update: contract('应用源域已登记设置区的字段补丁。', ['Durable'],
    object({ section_id: sectionId, patch: map }), { const: { updated: true } },
    { section_id: 'demo', patch: { enabled: true } }, { updated: true }),
  pipeline_registry_update: contract('接收管线域完整声明快照。', ['Durable'],
    object({ owner_epoch: { type: 'string', pattern: '^[1-9][0-9]*$' }, revision: positive, pipelines: array(pipeline),
      engine_requirements: object({ engines: strings, pipelines: { type: 'object', additionalProperties: strings } }) },
    ['owner_epoch', 'revision', 'pipelines']),
    object({ accepted: { const: true }, revision: positive, pipeline_count: count }),
    { owner_epoch: '1', revision: 1, pipelines: [], engine_requirements: { engines: [], pipelines: {} } }, { accepted: true, revision: 1, pipeline_count: 0 }),
  env_progress: contract('接收引擎环境供给进度并转发给界面。', ['Durable'],
    object({ needed: strings, missing: strings, failed: strings, skipped: strings, total: count, ready: count,
      current: nullableString, stage, mode: string, rate: count, log: string, updated_at: number },
    ['needed', 'total', 'ready', 'stage']),
    object({ accepted: { const: true }, stage, ready: count, total: count }),
    { needed: [], total: 0, ready: 0, stage: 'idle' }, { accepted: true, stage: 'idle', ready: 0, total: 0 }),
};
