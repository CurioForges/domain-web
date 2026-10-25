import React from 'react';
import {AtelierShell} from '../../library';
import PipelineLab from './PipelineLab';
import '../../styles/pipeline.css';
export default function PipelinePage(){return <AtelierShell workspace="管线实验" header={<div className="topbar"><strong>管线实验</strong></div>}><PipelineLab/></AtelierShell>;}
