/** Browser presentation only: preserve original SRT files and spoken text. */
export function subtitleVtt(source){
  const text=source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  if(text.startsWith('WEBVTT'))return text;
  return 'WEBVTT\n\n'+text.replace(/^(\d{2}:\d{2}:\d{2}),(\d{3})(\s+-->\s+)(\d{2}:\d{2}:\d{2}),(\d{3})(.*)$/gm,
    '$1.$2$3$4.$5$6');
}
