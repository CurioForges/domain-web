import React from 'react';
import {AtelierShell} from '../../library';
import DomainAssemblyDemo from '../../showcase/DomainAssemblyDemo';
import LogCardDemo from '../../showcase/LogCardDemo';
import BatchOneDemo from '../../showcase/BatchOneDemo';
import BatchTwoDemo from '../../showcase/BatchTwoDemo';
import BatchThreeDemo from '../../showcase/BatchThreeDemo';
import BatchFourDemo from '../../showcase/BatchFourDemo';
export default function WorkshopPage(){
  return <AtelierShell workspace="组件工坊" header={<div className="topbar"><div className="breadcrumb">开发工具 · <strong>复合组件工坊</strong></div></div>}><DomainAssemblyDemo/><LogCardDemo/><BatchOneDemo/><BatchTwoDemo/><BatchThreeDemo/><BatchFourDemo/></AtelierShell>;
}
