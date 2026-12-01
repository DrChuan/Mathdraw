import {build} from 'vite';
import react from '@vitejs/plugin-react';
import {mkdirSync,writeFileSync} from 'node:fs';
// Keep the existing Mathdraw workers unchanged in the desktop app. For a single
// offline HTML only, let Vite package those same workers into Blob URLs.
const inlineWorkers={name:'tms-inline-workers',enforce:'pre',transform(source,id){
 if(!/\/drawing\/use(?:HybridDrawing|CurveSampler|ConstraintSolver)\.ts$/.test(id))return;
 const imports=[];const code=source.replace(/new Worker\(new URL\((["'])(\.\/\w+\.worker\.ts)\1,\s*import\.meta\.url\),\s*\{\s*type:\s*["']module["']\s*\}\)/g,(_whole,_quote,path)=>{const name=`TMSWorker${imports.length}`;imports.push(`import ${name} from '${path}?worker&inline';`);return `new ${name}()`;});
 return imports.length?{code:imports.join('\n')+'\n'+code,map:null}:undefined;
}};
const result=await build({configFile:false,define:{'process.env.NODE_ENV':JSON.stringify('production')},plugins:[inlineWorkers,react()],logLevel:'warn',build:{write:false,lib:{entry:'MathSlides/src/player.tsx',formats:['iife'],name:'TMSPlayer'},minify:true}});
mkdirSync('.generated',{recursive:true});
writeFileSync('.generated/tms-player.js',(Array.isArray(result)?result:[result]).flatMap(r=>r.output).find(o=>o.type==='chunk').code);
