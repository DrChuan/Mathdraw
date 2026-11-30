use crate::vault;
use serde::Serialize;
use std::{collections::HashMap,fs,path::PathBuf,sync::Mutex};
use tauri::{Emitter,Manager,State};
use tauri_plugin_dialog::DialogExt;
#[derive(Clone,Serialize)]
pub struct SlideFile {pub content:String,pub path:String}
#[derive(Default)]
pub struct SlidesState {allowed:Mutex<HashMap<PathBuf,String>>,pending:Mutex<Option<SlideFile>>,ready:Mutex<bool>,drawing:Mutex<Option<serde_json::Value>>,fonts:Mutex<Option<std::sync::Arc<resvg::usvg::fontdb::Database>>>,recovery_gate:Mutex<()>}
fn validate(content:&str)->Result<(),String>{
 if content.len()>100*1024*1024{return Err("课件超过 100MB".into());}
 let v:serde_json::Value=serde_json::from_str(content).map_err(vault::err)?;
 if v["type"]!="tranmathslides"||v["version"]!=1||!v["slides"].is_array(){return Err("不是有效的 .tms 课件".into());}Ok(())
}
pub fn show(app:&tauri::AppHandle)->Result<(),String>{
 if let Some(w)=app.get_webview_window("slides"){w.show().map_err(vault::err)?;return w.set_focus().map_err(vault::err);}
 *app.state::<SlidesState>().ready.lock().map_err(vault::err)?=false;
 tauri::WebviewWindowBuilder::new(app,"slides",tauri::WebviewUrl::App("index.html?slides=1".into())).title("TranMathSlides").inner_size(1440.,900.).min_inner_size(1100.,700.).build().map_err(vault::err)?;Ok(())
}
pub fn receive(app:&tauri::AppHandle,path:PathBuf)->Result<(),String>{
 if !path.extension().is_some_and(|s|s.eq_ignore_ascii_case("tms")){return Err("请选择 .tms 课件".into());}
 let path=path.canonicalize().map_err(vault::err)?;
 if fs::metadata(&path).map_err(vault::err)?.len()>100*1024*1024{return Err("课件超过 100MB".into());}
 let content=fs::read_to_string(&path).map_err(vault::err)?;validate(&content)?;
 let state=app.state::<SlidesState>();state.allowed.lock().map_err(vault::err)?.insert(path.clone(),vault::hash(content.as_bytes()));
 let file=SlideFile{content,path:path.to_string_lossy().into_owned()};
 show(app)?;
 if *state.ready.lock().map_err(vault::err)?{app.emit_to("slides","slides-file",file).map_err(vault::err)?;}else{*state.pending.lock().map_err(vault::err)?=Some(file);}Ok(())
}
fn only(w:&tauri::WebviewWindow)->Result<(),String>{if w.label()!="slides"{return Err("此操作仅用于 TranMathSlides 窗口".into());}Ok(())}
#[tauri::command]
pub fn slides_ready(window:tauri::WebviewWindow,state:State<'_,SlidesState>)->Result<Option<SlideFile>,String>{only(&window)?;*state.ready.lock().map_err(vault::err)?=true;Ok(state.pending.lock().map_err(vault::err)?.take())}
#[tauri::command]
pub async fn slides_open(app:tauri::AppHandle,window:tauri::WebviewWindow)->Result<Option<SlideFile>,String>{only(&window)?;
 tauri::async_runtime::spawn_blocking(move||{let Some(file)=app.dialog().file().add_filter("TranMathSlides",&["tms"]).blocking_pick_file()else{return Ok(None)};let path=file.into_path().map_err(vault::err)?.canonicalize().map_err(vault::err)?;
 if fs::metadata(&path).map_err(vault::err)?.len()>100*1024*1024{return Err("课件超过 100MB".into());}let content=fs::read_to_string(&path).map_err(vault::err)?;validate(&content)?;app.state::<SlidesState>().allowed.lock().map_err(vault::err)?.insert(path.clone(),vault::hash(content.as_bytes()));Ok(Some(SlideFile{content,path:path.to_string_lossy().into_owned()}))}).await.map_err(vault::err)?
}
#[tauri::command]
pub async fn slides_save(app:tauri::AppHandle,window:tauri::WebviewWindow,name:String,content:String,extension:String,path:Option<String>)->Result<Option<String>,String>{only(&window)?;if !["tms","html"].contains(&extension.as_str()){return Err("导出格式无效".into());}if content.len()>200*1024*1024{return Err("文件超过 200MB".into());}if extension=="tms"{validate(&content)?;}
 tauri::async_runtime::spawn_blocking(move||{
 let existing=path.map(PathBuf::from).filter(|p|app.state::<SlidesState>().allowed.lock().is_ok_and(|a|a.contains_key(p)));
 let target=if extension=="tms"{existing}else{None};
 let path=if let Some(p)=target{p}else{let safe_name:String=name.chars().map(|c|if c.is_alphanumeric()||" -_".contains(c){c}else{'_'}).take(100).collect();let Some(file)=app.dialog().file().set_file_name(format!("{}.{}",safe_name,extension)).add_filter("TranMathSlides",&[extension.as_str()]).blocking_save_file()else{return Ok(None)};let mut p=file.into_path().map_err(vault::err)?;if !p.extension().is_some_and(|e|e.eq_ignore_ascii_case(&extension)){p.set_extension(&extension);}p};
 if fs::symlink_metadata(&path).is_ok_and(|m|m.file_type().is_symlink()){return Err("不能覆盖符号链接，请另存为".into());}if extension=="tms" {let state=app.state::<SlidesState>();let allowed=state.allowed.lock().map_err(vault::err)?;if let Some(expected)=allowed.get(&path){let bytes=fs::read(&path).map_err(vault::err)?;if vault::hash(&bytes)!=*expected{return Err("文件已被其他程序修改，请另存为以保留双方内容".into());}}}vault::atomic_write(&path,content.as_bytes())?;if extension=="tms"{app.state::<SlidesState>().allowed.lock().map_err(vault::err)?.insert(path.clone(),vault::hash(content.as_bytes()));}Ok(Some(path.to_string_lossy().into_owned()))
 }).await.map_err(vault::err)?
}

#[tauri::command]
pub async fn slides_outline(app:tauri::AppHandle,window:tauri::WebviewWindow,svg:String)->Result<String,String>{
 only(&window)?;if svg.len()>10*1024*1024{return Err("文字对象过大".into());}
 tauri::async_runtime::spawn_blocking(move||{let db=font_database(&app)?;let options=resvg::usvg::Options{fontdb:db,font_family:"Times New Roman".into(),..Default::default()};let tree=resvg::usvg::Tree::from_str(&svg,&options).map_err(vault::err)?;Ok(tree.to_string(&resvg::usvg::WriteOptions::default()))}).await.map_err(vault::err)?
}
#[tauri::command]
pub async fn slides_preview(app:tauri::AppHandle,window:tauri::WebviewWindow,content:String)->Result<(),String>{
 only(&window)?;if content.len()>200*1024*1024||!content.starts_with("<!doctype html>"){return Err("放映数据无效".into());}
 tauri::async_runtime::spawn_blocking(move||{let dir=app.path().app_cache_dir().map_err(vault::err)?.join("slides-preview");fs::create_dir_all(&dir).map_err(vault::err)?;let path=dir.join(format!("{}.html",uuid::Uuid::new_v4()));vault::atomic_write(&path,content.as_bytes())?;
 #[cfg(target_os="macos")]
 let result=std::process::Command::new("open").arg(&path).spawn();
 #[cfg(target_os="windows")]
 let result=std::process::Command::new("rundll32").arg("url.dll,FileProtocolHandler").arg(&path).spawn();
 #[cfg(not(any(target_os="macos",target_os="windows")))]
 let result=std::process::Command::new("xdg-open").arg(&path).spawn();
 result.map_err(vault::err)?;Ok(())}).await.map_err(vault::err)?
}

#[tauri::command]
pub fn slides_request_drawing(app:tauri::AppHandle,window:tauri::WebviewWindow)->Result<(),String>{only(&window)?;if app.get_webview_window("drawing").is_none(){return Err("请先打开 Mathdraw 绘图窗口".into());}app.emit_to("drawing","drawing-send-slides",()).map_err(vault::err)}
#[tauri::command]
pub fn slides_insert_drawing(app:tauri::AppHandle,window:tauri::WebviewWindow,drawing:serde_json::Value)->Result<(),String>{
 if window.label()!="drawing"||!drawing["objects"].is_array(){return Err("画板数据无效".into());}show(&app)?;let state=app.state::<SlidesState>();if *state.ready.lock().map_err(vault::err)?{app.emit_to("slides","slides-drawing",drawing).map_err(vault::err)?;}else{*state.drawing.lock().map_err(vault::err)?=Some(drawing);}Ok(())
}
#[tauri::command]
pub fn slides_take_drawing(window:tauri::WebviewWindow,state:State<'_,SlidesState>)->Result<Option<serde_json::Value>,String>{only(&window)?;Ok(state.drawing.lock().map_err(vault::err)?.take())}

fn font_database(app:&tauri::AppHandle)->Result<std::sync::Arc<resvg::usvg::fontdb::Database>,String>{
let state=app.state::<SlidesState>();let mut cache=state.fonts.lock().map_err(vault::err)?;let db=if let Some(db)=&*cache{db.clone()}else{let mut db=resvg::usvg::fontdb::Database::new();db.load_system_fonts();db.load_fonts_dir(app.path().resource_dir().map_err(vault::err)?.join("katex-fonts"));if cfg!(debug_assertions){db.load_fonts_dir(std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../node_modules/katex/dist/fonts"));}db.load_fonts_dir(app.path().app_config_dir().map_err(vault::err)?.join("drawing").join("fonts"));db.set_serif_family("Times New Roman");let db=std::sync::Arc::new(db);*cache=Some(db.clone());db};drop(cache);Ok(db)
}
#[tauri::command]
pub async fn slides_fonts(app:tauri::AppHandle,window:tauri::WebviewWindow)->Result<Vec<String>,String>{
 only(&window)?;
 tauri::async_runtime::spawn_blocking(move||{
  let db=font_database(&app)?;
  let names:std::collections::BTreeSet<String>=db.faces().flat_map(|face|face.families.iter().map(|(name,_)|name.clone())).filter(|name|!name.starts_with('.')&&!name.starts_with("KaTeX_")).collect();
  Ok(names.into_iter().collect())
 }).await.map_err(vault::err)?
}

#[tauri::command]
pub async fn slides_recover(app:tauri::AppHandle,window:tauri::WebviewWindow)->Result<Option<String>,String>{
 only(&window)?;tauri::async_runtime::spawn_blocking(move||{let p=app.path().app_config_dir().map_err(vault::err)?.join("slides/recovery.json");if !p.exists(){return Ok(None);}if p.metadata().map_err(vault::err)?.len()>100*1024*1024{return Err("恢复文件过大".into());}let content=fs::read_to_string(p).map_err(vault::err)?;validate(&content)?;Ok(Some(content))}).await.map_err(vault::err)?
}
#[tauri::command]
pub async fn slides_recover_save(app:tauri::AppHandle,window:tauri::WebviewWindow,content:String)->Result<(),String>{
 only(&window)?;validate(&content)?;tauri::async_runtime::spawn_blocking(move||{let state=app.state::<SlidesState>();let _gate=state.recovery_gate.lock().map_err(vault::err)?;let dir=app.path().app_config_dir().map_err(vault::err)?.join("slides");fs::create_dir_all(&dir).map_err(vault::err)?;vault::atomic_write(&dir.join("recovery.json"),content.as_bytes())}).await.map_err(vault::err)?
}
