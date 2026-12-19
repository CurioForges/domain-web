/** Build channel_id -> channel_name lookup from daemons.channels. */
export function buildChannelNameMap(channels) {
  const names = new Map();
  if (!Array.isArray(channels)) return names;
  for (const channel of channels) {
    const id = typeof channel?.channel_id === 'string' ? channel.channel_id.trim() : '';
    const name = typeof channel?.channel_name === 'string' ? channel.channel_name.trim() : '';
    if (id && name) names.set(id, name);
  }
  return names;
}

/** Resolve one breakdown row without inventing a name for an unknown channel. */
export function breakdownLabel(groupBy, value, channelNames) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '未分类';
  if (groupBy !== 'channel_id') return raw;
  return channelNames?.get(raw) || raw;
}
