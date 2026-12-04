import {useEffect,useRef,useState} from 'react';
import type {ConstraintProblem,SolutionBranch} from './constraints/types';
import {useConstraintSolver} from './useConstraintSolver';

export interface ConditionTrial {
  documentId:string;
  revision:string;
  branch?:SolutionBranch;
  build:(sources:string[])=>ConstraintProblem;
}

export function ConditionDraftFreedom({trial,sources}:{trial:ConditionTrial;sources:string[]}){
  const key=JSON.stringify(sources),latest=useRef(trial),solver=useConstraintSolver(trial.documentId);
  latest.current=trial;
  const [estimate,setEstimate]=useState<{key:string;revision:string;branch?:SolutionBranch}|null>(null);
  useEffect(()=>{
    if(key==='[]')return;
    let active=true;
    const revision=latest.current.revision;
    const timer=setTimeout(async()=>{
      try{
        const {build,branch}=latest.current,problem=build(JSON.parse(key));
        const result=await solver.solve({problem,budget:1200,seeds:branch?[branch.positions]:undefined,seedValues:branch?[branch.values??{}]:undefined});
        if(active)setEstimate({key,revision,branch:result.branches[0]});
      }catch{if(active)setEstimate({key,revision});}
    },350);
    return()=>{active=false;clearTimeout(timer);solver.cancel();};
  },[key,trial.revision,trial.documentId]);
  if(!sources.length)return null;
  const current=estimate?.key===key&&estimate.revision===trial.revision?estimate:null;
  const before=trial.branch?.dof;
  const estimateText=current?.branch?`预计自由度 ${before===undefined?'':`${before} → `}${current.branch.dof}`:'待加入条件暂无自由度结果';
  return <small className="constraint-draft-freedom" role="status">{current?estimateText:'正在试算待加入条件的自由度…'}</small>;
}
