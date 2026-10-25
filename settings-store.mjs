const CATALOG = 'web_settings_catalog';
const VALUES = 'web_settings_values';
const locks = new Map();

function assertObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label + ' 必须是对象');
}
function sectionKey(domain, sectionId) { return domain + '.' + sectionId; }
function valueKey(domain, sectionId) { return 'values.' + domain + '.' + sectionId; }
function resolveFieldOptions(field, resolveOptionsRef, { markUnavailable = false } = {}) {
  if (typeof field.options_ref !== 'string') return field;
  const options = resolveOptionsRef?.(field.options_ref);
  if (Array.isArray(options)) return { ...field, options: structuredClone(options) };
  const { options: _staleOptions, ...unresolved } = field;
  if (!markUnavailable) return unresolved;
  return {
    ...unresolved,
    options: [],
    readOnly: true,
    help: [field.help, '等待管线域提供可选项。'].filter(Boolean).join(' · '),
  };
}
function resolveSchemaOptions(schema, resolveOptionsRef, options) {
  return { ...schema, fields: (schema.fields || []).map(field => resolveFieldOptions(field, resolveOptionsRef, options)) };
}
function lockFor(key, work) {
  const previous = locks.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(work);
  locks.set(key, next);
  return next.finally(() => { if (locks.get(key) === next) locks.delete(key); });
}
async function query(domain, category, recordId) {
  const result = await domain.storageQueryAsync({ category, recordId, limit: 1 });
  return result.items?.[0] || null;
}
async function readSection(domain, owner, sectionId) {
  const row = await query(domain, CATALOG, sectionKey(owner, sectionId));
  if (!row) throw Object.assign(new Error('设置区未注册：' + owner + '/' + sectionId), { httpStatus: 404 });
  return row.data;
}
function validateValue(field, value) {
  if (value === null && field.nullable) return;
  const type = field.type;
  if (type === 'boolean') { if (typeof value !== 'boolean') throw new Error(field.label + ' 必须为布尔值'); return; }
  if (['integer', 'number'].includes(type)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || (type === 'integer' && !Number.isInteger(value))) throw new Error(field.label + ' 数值无效');
    if (field.min != null && value < field.min) throw new Error(field.label + ' 不能小于 ' + field.min);
    if (field.max != null && value > field.max) throw new Error(field.label + ' 不能大于 ' + field.max);
    return;
  }
  if (type === 'string_list') { if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) throw new Error(field.label + ' 必须是字符串列表'); return; }
  if (type === 'json') { assertObject(value, field.label); return; }
  if (typeof value !== 'string') throw new Error(field.label + ' 必须为文本');
  if (field.options?.length && !field.options.some(option => (typeof option === 'string' ? option : option.value) === value)) throw new Error(field.label + ' 不在可选范围内');
}
function publicSection(schema, values) {
  const value = { ...values }, secrets = {};
  for (const field of schema.fields || []) if (field.secret) { secrets[field.name] = Boolean(value[field.name]); delete value[field.name]; }
  return { ...schema, values: value, secrets };
}
export async function registerSettings(domain, msg, { resolveOptionsRef } = {}) {
  const owner = msg.source_domain;
  if (typeof owner !== 'string' || !owner.trim() || !Array.isArray(msg.data?.sections)) throw new Error('设置注册消息无效');
  for (const section of msg.data.sections) {
    if (!section || typeof section.id !== 'string' || !/^[a-z0-9_-]+$/i.test(section.id) || !Array.isArray(section.fields)) throw new Error('设置区声明无效');
    const names = new Set();
    for (const field of section.fields) {
      if (!field || typeof field.name !== 'string' || names.has(field.name) || !['string','password','url','textarea','boolean','integer','number','string_list','json'].includes(field.type)) throw new Error('设置字段声明无效');
      names.add(field.name);
    }
    const key = sectionKey(owner, section.id);
    await lockFor(key, async () => {
      const previousValues = await query(domain, VALUES, key);
      const fields = section.fields.filter(field => !field.hidden).map(field => resolveFieldOptions(field, resolveOptionsRef));
      const schema = { id: section.id, domain: owner, label: section.label || section.id, description: section.description || '', fields };
      await domain.storageInsertAsync(key, CATALOG, schema, true);
      const valueId = valueKey(owner, section.id);
      const valuesRow = await query(domain, VALUES, valueId);
      if (!valuesRow) {
        const values = Object.fromEntries(schema.fields.filter(field => Object.hasOwn(field, 'default')).map(field => [field.name, field.default]));
        const initial = msg.data.initial_values?.[section.id] || {};
        assertObject(initial, '初始设置');
        for (const field of schema.fields) if (Object.hasOwn(initial, field.name)) { validateValue(field, initial[field.name]); values[field.name] = initial[field.name]; }
        for (const field of schema.fields) if (Object.hasOwn(previousValues?.data || {}, field.name)) values[field.name] = previousValues.data[field.name];
        await domain.storageInsertAsync(valueId, VALUES, values, true);
      }
    });
  }
  return {
    registered: msg.data.sections.map(section => section.id),
    locations: Object.fromEntries(msg.data.sections.map(section => [section.id, {
      domain: 'web',
      category: VALUES,
      record_id: valueKey(owner, section.id),
    }])),
  };
}
export async function listSettings(domain, { resolveOptionsRef } = {}) {
  const [catalog, values] = await Promise.all([
    domain.storageQueryAsync({ category: CATALOG, limit: 500 }),
    domain.storageQueryAsync({ category: VALUES, limit: 500 }),
  ]);
  const valueMap = new Map((values.items || []).map(row => [row.record_id, row.data]));
  return (catalog.items || []).map(row => {
    const schema = resolveSchemaOptions(row.data, resolveOptionsRef, { markUnavailable: true });
    return publicSection(schema, valueMap.get(valueKey(schema.domain, schema.id)) || {});
  }).sort((a,b) => a.domain.localeCompare(b.domain) || a.label.localeCompare(b.label));
}
export async function updateSettings(domain, input, { resolveOptionsRef } = {}) {
  if (typeof input?.domain !== 'string' || typeof input?.section_id !== 'string') throw new Error('缺少设置区 ID');
  assertObject(input.patch, '设置补丁');
  const key = sectionKey(input.domain, input.section_id);
  return lockFor(key, async () => {
    const storedSchema = await readSection(domain, input.domain, input.section_id);
    const schema = resolveSchemaOptions(storedSchema, resolveOptionsRef, { markUnavailable: true });
    const fields = new Map(schema.fields.map(field => [field.name, field]));
    const patch = {};
    for (const [name, value] of Object.entries(input.patch)) {
      const field = fields.get(name);
      if (!field) throw new Error('未知设置字段：' + name);
      if (field.secret && value === '') continue;
      if (field.options_ref && !field.options?.length) throw new Error(field.label + ' 的管线选项暂不可用');
      validateValue(field, value);
      patch[name] = value;
    }
    const valueId = valueKey(input.domain, input.section_id);
    const row = await query(domain, VALUES, valueId);
    const next = { ...(row?.data || {}), ...patch };
    await domain.storageInsertAsync(valueId, VALUES, next, true);
    return publicSection(schema, next);
  });
}
