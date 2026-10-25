// Frontend-only contract fixture; these are not generated task artifacts.
export const resultSampleOutput={
  generated_title:'样例｜城市漫游：从清晨的街角到夜幕下的灯火，一段关于日常与远方的影像记录',
  generated_short_title:'样例｜在城市里，重新发现日常',
  generated_description:'这是一份用于审核布局的示例发布文案。沿着街道、河岸与旧建筑，我们用影像记录城市里容易被忽略的细节。\n\n第一段介绍拍摄的背景与路线，第二段讲述街区的变化和人物故事，最后回到创作本身：怎样用声音、字幕与画面组织一段完整的叙述。这里保留完整段落和换行，方便检查长文案是否清晰、易读、易于复制。\n\n播放器使用两分钟本地合成测试素材，封面为矢量示意图。这些内容仅用于界面展示，不代表真实任务产出。',
  generated_tags:['城市漫游','影像记录','旅行','街区故事','日常观察','创作','双语字幕','声音设计','人文','示例素材'],
  generated_chapters:['清晨街角 · 故事从这里开始','沿着河岸 · 发现被忽略的细节','旧街与新声 · 城市里的日常片段','街市里的烟火气','穿过公园的清晨光线','咖啡店中的片刻停留','建筑与光影','小巷深处的人物故事','黄昏的城市轮廓','回到创作 · 让影像与声音相遇'].map((content,index)=>({start_second:index*12,content})),
  youtube_channel:'Atelier 示例频道',youtube_title:'A walk through the city — stories around us',source_lang:'en',target_lang:'zh',video_duration_sec:120,series:'城市观察 · 示例',
};
export const resultSampleMedia={
  waveformTracks:[{src:'/sample-dub.wav',label:'配音（合成样例）'},{src:'/sample-music.wav',label:'伴奏（合成样例）'}],
  translatedVideo:{src:'/sample-result-long.mp4',label:'译制版测试视频'},originalVideo:{src:'/sample-result-long.mp4',label:'原版测试视频'},
  translatedSubtitles:[{src:'/sample-result-zh.vtt',label:'译文',lang:'zh'},{src:'/sample-result-en.vtt',label:'原文',lang:'en'}],
  originalSubtitles:[{src:'/sample-result-en.vtt',label:'原文',lang:'en'}],
  covers:[['16x9','16:9'],['4x3','4:3'],['1x1','1:1'],['3x4','3:4']].map(([id,ratio])=>({src:`/sample-result-${id}.svg`,field:`sample_${id}`,label:ratio,ratio})),
  files:[{field:'target_srt',label:'中文字幕 · VTT',src:'/sample-result-zh.vtt'},{field:'source_srt',label:'原文字幕 · VTT',src:'/sample-result-en.vtt'}],
};
