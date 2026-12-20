const GLOSSARY = {
  domain: 'pipelines',
  category: 'pipelines_glossary_terms',
};
const GLOSSARY_PAGE_LIMIT = 2000;
const GLOSSARY_ORDER = { column: 'created_at', direction: 'desc' };

/**
 * Read every glossary term through StorageQuery cursor pagination.
 *
 * The legacy non-paged query stops after its first 2000 rows in created_at
 * order, so terms discovered by newer tasks fall off the end of the page.
 * Keep the cursor in newest-first order so newly discovered terms show first.
 */
export async function loadGlossaryTerms(storageQuery, { limit = GLOSSARY_PAGE_LIMIT } = {}) {
  const items = [];
  const seenCursors = new Set();
  let cursor;

  for (;;) {
    const response = await storageQuery({
      ...GLOSSARY,
      limit,
      page: true,
      order_by: GLOSSARY_ORDER,
      ...(cursor === undefined ? {} : { cursor }),
    });
    const page = response?.data ?? response;
    if (!page || !Array.isArray(page.items) || typeof page.has_more !== 'boolean') {
      throw new Error('名词对照分页响应缺少 items/has_more');
    }
    items.push(...page.items);
    if (!page.has_more) return items;

    const nextCursor = page.next_cursor;
    if (typeof nextCursor !== 'string' || !nextCursor) {
      throw new Error('名词对照分页 has_more 但缺少 next_cursor');
    }
    if (seenCursors.has(nextCursor)) {
      throw new Error('名词对照分页游标没有前进');
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
}
