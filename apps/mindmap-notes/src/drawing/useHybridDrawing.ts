import { normalizeDrawing } from './model';
import { useEffect, useRef, type RefObject } from 'react';
import type { HybridRequest, HybridResponse } from './hybrid.worker';
import type { HybridTarget } from './hybridSolver';
import type { DrawingChange, DrawingDocument } from './types';

interface Motion {
  before: DrawingDocument;
  current: DrawingDocument;
  queued?: HybridTarget;
  running: boolean;
  released: boolean;
  historyRecorded: boolean;
}

export function useHybridDrawing(docRef:RefObject<DrawingDocument>,change:DrawingChange,onError:(error:string)=>void) {
  const worker=useRef<Worker|null>(null), requests=useRef(new Map<number,(r:HybridResponse)=>void>()), sequence=useRef(0);
  const motion=useRef<Motion|null>(null), edit=useRef(0);
  const request=(doc:DrawingDocument,target?:HybridTarget,exact=false)=>{
    if (!worker.current) {
      const instance=new Worker(new URL('./hybrid.worker.ts',import.meta.url),{type:'module'});
      instance.onmessage=({data}:MessageEvent<HybridResponse>)=>{
        const accept=requests.current.get(data.id);
        requests.current.delete(data.id);
        accept?.(data);
      };
      instance.onerror=()=>{
        instance.terminate();
        worker.current=null;
        for (const [id,accept] of requests.current) accept({id,error:'无法启动混合作图求解'});
        requests.current.clear();
      };
      worker.current=instance;
    }
    const id=++sequence.current;
    return new Promise<HybridResponse>(resolve=>{
      requests.current.set(id,resolve);
      worker.current!.postMessage({id,doc,target,exact} satisfies HybridRequest);
    });
  };
  useEffect(()=>{
    const stop=()=>{motion.current=null;edit.current++;};
    window.addEventListener('drawing-history',stop);
    return ()=>{
      window.removeEventListener('drawing-history',stop);
      stop();
      worker.current?.terminate();
      worker.current=null;
      for (const [id,accept] of requests.current) accept({id,error:'求解已取消'});
      requests.current.clear();
    };
  },[]);
  const submit=async(next:DrawingDocument)=>{
    const base=docRef.current, revision=++edit.current;
    motion.current=null;
    if (!next.hybrid?.conditions.length&&!base.hybrid?.conditions.length) {
      if (change(next)) return;
      throw Error('无法保存混合作图定义');
    }
    const response=await request(next);
    const current=docRef.current;
    if (revision!==edit.current||current.id!==base.id||JSON.stringify(current.objects)!==JSON.stringify(base.objects)||JSON.stringify(current.hybrid)!==JSON.stringify(base.hybrid))
      throw Error('画布已更新，请重新提交');
    if ('error' in response) throw Error(response.error);
    if (!change(normalizeDrawing({...response.doc,view:current.view}))) throw Error('无法保存混合作图定义');
  };
  const analyze=async()=>{
    const base=docRef.current,revision=++edit.current;
    const response=await request(base,undefined,true);
    const current=docRef.current;
    if(revision!==edit.current||current.id!==base.id||JSON.stringify([current.objects,current.hybrid?.conditions,current.planes,current.coordinateFrame,current.coordinateOriginId,current.dimension])!==JSON.stringify([base.objects,base.hybrid?.conditions,base.planes,base.coordinateFrame,base.coordinateOriginId,base.dimension]))throw Error('画布已更新，请重新解析');
    if('error' in response)throw Error(response.error);
    change({...response.doc,view:current.view},false);
  };
  const begin=()=>{
    edit.current++;
    const before=docRef.current;
    motion.current={before,current:before,running:false,released:false,historyRecorded:false};
  };
  const complete=(state:Motion)=>{
    if (state.historyRecorded) change(docRef.current,false,'complete');
    motion.current=null;
  };
  const pump=async(state:Motion)=>{
    if (state.running) return;
    state.running=true;
    while (motion.current===state&&state.queued) {
      const target=state.queued;
      state.queued=undefined;
      const response=await request({...state.current,view:state.before.view},target);
      const current=docRef.current;
      if (motion.current!==state||current.id!==state.before.id) return;
      if (current!==state.current&&JSON.stringify(current.objects)!==JSON.stringify(state.current.objects)) {
        motion.current=null;
        return;
      }
      if ('error' in response) { if(state.released) onError(response.error); continue; }
      const next={...response.doc,view:current.view};
      if (JSON.stringify(next.objects)!==JSON.stringify(current.objects)&&change(next,!state.historyRecorded,'continuous')) {
        state.historyRecorded=true;
        state.current=docRef.current;
      }
    }
    state.running=false;
    if (motion.current===state&&state.released) complete(state);
  };
  return {
    submit, analyze, begin,
    move(target:HybridTarget) {
      const state=motion.current;
      if (!state) return;
      state.queued=target;
      void pump(state);
    },
    cancel() {motion.current=null;},
    finish() {
      const state=motion.current;
      if (!state) return;
      state.released=true;
      if (!state.running) complete(state);
    },
  };
}
