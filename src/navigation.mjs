/** Only known app pages use client navigation; media, external links and modified clicks stay native. */
export function internalPageUrl(event,anchor,currentHref,paths){
  if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||!anchor)return null;
  if(anchor.hasAttribute('download')||anchor.getAttribute('target')&&anchor.getAttribute('target')!=='_self')return null;
  const current=new URL(currentHref),next=new URL(anchor.href,current);
  if(next.origin!==current.origin||!paths.has(next.pathname.replace(/\/+$/,'')||'/'))return null;
  if(next.pathname===current.pathname&&(next.hash||next.search!==current.search))return null;
  return next;
}
