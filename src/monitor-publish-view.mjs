/**
 * 发布目标相关界面要不要出现。
 *
 * 发布域（publishers）是付费域，可能根本没装，也可能装了没启动。那种情况下
 * "发布目标 / 未绑定" 这种说法没有意义——不是"这个频道没绑"，而是这个能力不在。
 * 判断依据只有一个：内核快照里它有 active 实例。快照还没到手时也先不显示，
 * 免得先闪一下"未绑定"再消失。
 */

/** 内核快照里这个域是否 active（有实例在跑）。 */
export function domainActive(domains, domainId) {
  if (!Array.isArray(domains) || !domainId) return false;
  return domains.some(
    domain =>
      domain &&
      domain.domain_id === domainId &&
      String(domain.status || '').toLowerCase() === 'active',
  );
}

/** 该不该显示发布目标（筛选器、卡片脚注、"未绑定"） */
export function publishTargetsVisible(availability) {
  if (!availability || availability.initialized !== true) return false;
  return domainActive(availability.domains, 'publishers');
}

/**
 * 最终生效的发布目标筛选值。
 *
 * 控件隐藏后残留的筛选值不能继续过滤列表，否则用户会看到一个"空列表"
 * 却找不到能清掉它的控件。
 */
export function effectivePublishFilter(availability, filter) {
  if (!publishTargetsVisible(availability)) return '';
  return filter || '';
}
