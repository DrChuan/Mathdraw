import {analyzeHybridExact,solveHybrid,type HybridTarget} from './hybridSolver';
import type {DrawingDocument} from './types';

export interface HybridRequest {id:number;doc:DrawingDocument;target?:HybridTarget;exact?:boolean}
export type HybridResponse = {id:number;doc:DrawingDocument} | {id:number;error:string};

self.onmessage = ({data}: MessageEvent<HybridRequest>) => {
  const {id,doc,target}=data;
  try {self.postMessage({id,doc:data.exact?analyzeHybridExact(doc):solveHybrid(doc,target,target?100:900)} satisfies HybridResponse);}
  catch (error) {self.postMessage({id,error:(error as Error).message} satisfies HybridResponse);}
};
