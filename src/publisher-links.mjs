export const publishAccountAnchor = key => `publish-account-${String(key)}`;
export function publishAccountHref(key) {
  return key ? `/publishers?account_key=${encodeURIComponent(key)}#${encodeURIComponent(publishAccountAnchor(key))}` : '/publishers';
}
