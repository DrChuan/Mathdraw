import type { SolutionBranch } from "./constraints/types";

export function ConstraintFreedom({branch,status,coordinate=false}:{branch?:SolutionBranch;status:string;coordinate?:boolean}) {
  return <div className="constraint-freedom" role="status" aria-live="polite">
    <strong>{coordinate?'体系自由度':'构型自由度'} {branch?.dof??'—'}</strong>
    <span>参照下可运动维数 {branch?(branch.motionDof??'—'):'—'}</span>
    {status==='pending'?<span>{branch?'正在更新 · 上次结果':'正在计算…'}</span>:status!=='ready'?<span>{branch?'上次有效结果':'暂无有效构型'}</span>:branch?.rigidityPending?<span>局部估计</span>:null}
  </div>;
}
