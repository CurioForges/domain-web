import React from 'react';
import {AtelierShell,PageHeading,RuntimeNavigation,SchedulerStatisticsCard} from '../../library';
export default function HomePage() {
  return <AtelierShell workspace="工作空间" navigation={<RuntimeNavigation active="home"/>} activePage="home">
    <PageHeading title="系统总览" description="查看任务执行与发布情况。"/>
    <SchedulerStatisticsCard/>
  </AtelierShell>;
}
