/** Tauri destroys the window after this handler resolves unless cancelled.
 * Finish recovery first, and prevent repeated requests from opening dialogs. */
export function closeHandler(options:{dirty:()=>boolean;confirm:()=>Promise<boolean>;flush:()=>Promise<unknown>;error:(e:unknown)=>void}){
 let closing=false;
 return async(event:{preventDefault:()=>void})=>{
  if(closing){event.preventDefault();return;}closing=true;
  try{
   if(options.dirty()&&!await options.confirm()){event.preventDefault();closing=false;return;}
   await options.flush();
  }catch(e){event.preventDefault();closing=false;options.error(e);}
 };
}
