// Display-only fixture. Never sent to a handler or persisted.
const hour=3600;
const midnight=Date.UTC(2026,9,18)/1000-8*hour;
const at=(h,m=0)=>midnight+h*hour+m*60;
const utcProfile=local=>Array.from({length:24},(_,h)=>local[(h+8)%24]);
const allocations=[
  {id:'sample-1',task_type:'视频翻译 · 科技访谈',start_ts:at(18,30),est_duration_min:55},
  {id:'sample-2',task_type:'视频翻译 · 城市漫游',start_ts:at(19,30),est_duration_min:40},
  {id:'sample-3',task_type:'每日新闻摘要',start_ts:at(22),est_duration_min:25},
];
export const scheduleSample={
  profile_days:21,utilization:.38,median_dur_min:42,pending_allocations:3,
  tz_offset_beijing:8,idle_threshold:.3,computed_at:at(17,45),last_update:'2026-10-18',
  today_profile:utcProfile([.12,.09,.08,.06,.08,.13,.22,.36,.54,.68,.78,.72,.58,.63,.83,.75,.55,.38,.22,.17,.24,.34,.19,.14]),
  hourly_base:utcProfile([.16,.12,.10,.09,.10,.15,.25,.39,.48,.61,.68,.64,.55,.58,.72,.67,.52,.41,.29,.25,.31,.37,.25,.18]),
  idle_windows:[
    {rank:1,start_h:16,end_h:22,len_h:6,mean_occ:.093},
    {rank:2,start_h:10,end_h:13,len_h:3,mean_occ:.21},
    {rank:3,start_h:14,end_h:16,len_h:2,mean_occ:.165},
  ],
  next_slot:{start_ts:at(18,30),idle:true,occupancy:.22,est_duration_min:55},
  allocations,
};
