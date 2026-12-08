use crate::file_io;
use serde::Serialize;
use std::{collections::HashMap,fs,path::PathBuf,sync::Mutex};
use tauri::{Emitter,Manager,State};
use tauri_plugin_dialog::DialogExt;
#[derive(Clone,Serialize)]
pub struct SlideFile {pub content:String,pub path:String}
#[derive(Default)]
pub struct SlidesState {allowed:Mutex<HashMap<PathBuf,String>>,pending:Mutex<Option<SlideFile>>,ready:Mutex<bool>,fonts:Mutex<Option<std::sync::Arc<resvg::usvg::fontdb::Database>>>,recovery_gate:Mutex<()>}
pub(crate) fn validate(content:&str)->Result<(),String>{
 if content.len()>100*1024*1024{return Err("课件超过 100MB".into());}
 let v:serde_json::Value=serde_json::from_str(content).map_err(file_io::err)?;
 if v["type"]!="tranmathslides"||v["version"]!=1||!v["slides"].is_array(){return Err("不是有效的 .tms 课件".into());}Ok(())
}
pub fn receive(app:&tauri::AppHandle,path:PathBuf)->Result<(),String>{
 if !path.extension().is_some_and(|s|s.eq_ignore_ascii_case("tms")){return Err("请选择 .tms 课件".into());}
 let path=path.canonicalize().map_err(file_io::err)?;
 if fs::metadata(&path).map_err(file_io::err)?.len()>100*1024*1024{return Err("课件超过 100MB".into());}
 let content=fs::read_to_string(&path).map_err(file_io::err)?;validate(&content)?;
 let state=app.state::<SlidesState>();state.allowed.lock().map_err(file_io::err)?.insert(path.clone(),file_io::hash(content.as_bytes()));
 let file=SlideFile{content,path:path.to_string_lossy().into_owned()};

 if *state.ready.lock().map_err(file_io::err)?{app.emit_to("slides","slides-file",file).map_err(file_io::err)?;}else{*state.pending.lock().map_err(file_io::err)?=Some(file);}Ok(())
}
fn only(w:&tauri::WebviewWindow)->Result<(),String>{if w.label()!="slides"{return Err("此操作仅用于 TranMathSlides 窗口".into());}Ok(())}
#[tauri::command]
pub fn slides_ready(window:tauri::WebviewWindow,state:State<'_,SlidesState>)->Result<Option<SlideFile>,String>{only(&window)?;*state.ready.lock().map_err(file_io::err)?=true;Ok(state.pending.lock().map_err(file_io::err)?.take())}
#[tauri::command]
pub async fn slides_open(app:tauri::AppHandle,window:tauri::WebviewWindow)->Result<Option<SlideFile>,String>{only(&window)?;
 tauri::async_runtime::spawn_blocking(move||{let Some(file)=app.dialog().file().add_filter("TranMathSlides",&["tms"]).blocking_pick_file()else{return Ok(None)};let path=file.into_path().map_err(file_io::err)?.canonicalize().map_err(file_io::err)?;
 if fs::metadata(&path).map_err(file_io::err)?.len()>100*1024*1024{return Err("课件超过 100MB".into());}let content=fs::read_to_string(&path).map_err(file_io::err)?;validate(&content)?;app.state::<SlidesState>().allowed.lock().map_err(file_io::err)?.insert(path.clone(),file_io::hash(content.as_bytes()));Ok(Some(SlideFile{content,path:path.to_string_lossy().into_owned()}))}).await.map_err(file_io::err)?
}
#[tauri::command]
pub async fn slides_save(app:tauri::AppHandle,window:tauri::WebviewWindow,name:String,content:String,extension:String,path:Option<String>)->Result<Option<String>,String>{only(&window)?;if !["tms","html"].contains(&extension.as_str()){return Err("导出格式无效".into());}if content.len()>200*1024*1024{return Err("文件超过 200MB".into());}if extension=="tms"{validate(&content)?;}
 tauri::async_runtime::spawn_blocking(move||{
 let existing=path.map(PathBuf::from).filter(|p|app.state::<SlidesState>().allowed.lock().is_ok_and(|a|a.contains_key(p)));
 let target=if extension=="tms"{existing}else{None};
 let path=if let Some(p)=target{p}else{let safe_name:String=name.chars().map(|c|if c.is_alphanumeric()||" -_".contains(c){c}else{'_'}).take(100).collect();let Some(file)=app.dialog().file().set_file_name(format!("{}.{}",safe_name,extension)).add_filter("TranMathSlides",&[extension.as_str()]).blocking_save_file()else{return Ok(None)};let mut p=file.into_path().map_err(file_io::err)?;if !p.extension().is_some_and(|e|e.eq_ignore_ascii_case(&extension)){p.set_extension(&extension);}p};
 if fs::symlink_metadata(&path).is_ok_and(|m|m.file_type().is_symlink()){return Err("不能覆盖符号链接，请另存为".into());}if extension=="tms" {let state=app.state::<SlidesState>();let allowed=state.allowed.lock().map_err(file_io::err)?;if let Some(expected)=allowed.get(&path){let bytes=fs::read(&path).map_err(file_io::err)?;if file_io::hash(&bytes)!=*expected{return Err("文件已被其他程序修改，请另存为以保留双方内容".into());}}}file_io::atomic_write(&path,content.as_bytes())?;if extension=="tms"{app.state::<SlidesState>().allowed.lock().map_err(file_io::err)?.insert(path.clone(),file_io::hash(content.as_bytes()));}Ok(Some(path.to_string_lossy().into_owned()))
 }).await.map_err(file_io::err)?
}

#[tauri::command]
pub async fn slides_outline(app:tauri::AppHandle,window:tauri::WebviewWindow,svg:String)->Result<String,String>{
 only(&window)?;if svg.len()>10*1024*1024{return Err("文字对象过大".into());}
 tauri::async_runtime::spawn_blocking(move||{let db=font_database(&app)?;let options=resvg::usvg::Options{fontdb:db,font_family:"Times New Roman".into(),..Default::default()};let tree=resvg::usvg::Tree::from_str(&svg,&options).map_err(file_io::err)?;Ok(tree.to_string(&resvg::usvg::WriteOptions::default()))}).await.map_err(file_io::err)?
}
#[tauri::command]
pub async fn slides_preview(app:tauri::AppHandle,window:tauri::WebviewWindow,content:String)->Result<(),String>{
 only(&window)?;if content.len()>200*1024*1024||!content.starts_with("<!doctype html>"){return Err("放映数据无效".into());}
 tauri::async_runtime::spawn_blocking(move||{let dir=app.path().app_cache_dir().map_err(file_io::err)?.join("slides-preview");fs::create_dir_all(&dir).map_err(file_io::err)?;let path=dir.join(format!("{}.html",uuid::Uuid::new_v4()));file_io::atomic_write(&path,content.as_bytes())?;
 #[cfg(target_os="macos")]
 let result=std::process::Command::new("open").arg(&path).spawn();
 #[cfg(target_os="windows")]
 let result=std::process::Command::new("rundll32").arg("url.dll,FileProtocolHandler").arg(&path).spawn();
 #[cfg(not(any(target_os="macos",target_os="windows")))]
 let result=std::process::Command::new("xdg-open").arg(&path).spawn();
 result.map_err(file_io::err)?;Ok(())}).await.map_err(file_io::err)?
}

fn font_database(app:&tauri::AppHandle)->Result<std::sync::Arc<resvg::usvg::fontdb::Database>,String>{
let state=app.state::<SlidesState>();let mut cache=state.fonts.lock().map_err(file_io::err)?;let db=if let Some(db)=&*cache{db.clone()}else{let mut db=resvg::usvg::fontdb::Database::new();db.load_system_fonts();db.load_fonts_dir(app.path().resource_dir().map_err(file_io::err)?.join("katex-fonts"));if cfg!(debug_assertions){db.load_fonts_dir(std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../node_modules/katex/dist/fonts"));}db.load_fonts_dir(crate::toolbox::drawing_settings(&app)?.join("drawing").join("fonts"));db.set_serif_family("Times New Roman");let db=std::sync::Arc::new(db);*cache=Some(db.clone());db};drop(cache);Ok(db)
}
#[tauri::command]
pub async fn slides_fonts(app:tauri::AppHandle,window:tauri::WebviewWindow)->Result<Vec<String>,String>{
 only(&window)?;
 tauri::async_runtime::spawn_blocking(move||{
  let db=font_database(&app)?;
  let names:std::collections::BTreeSet<String>=db.faces().flat_map(|face|face.families.iter().map(|(name,_)|name.clone())).filter(|name|!name.starts_with('.')&&!name.starts_with("KaTeX_")).collect();
  Ok(names.into_iter().collect())
 }).await.map_err(file_io::err)?
}

#[tauri::command]
pub async fn slides_recover(app:tauri::AppHandle,window:tauri::WebviewWindow)->Result<Option<String>,String>{
 only(&window)?;tauri::async_runtime::spawn_blocking(move||{let p=crate::toolbox::drawing_settings(&app)?.join("slides/recovery.json");if !p.exists(){return Ok(None);}if p.metadata().map_err(file_io::err)?.len()>100*1024*1024{return Err("恢复文件过大".into());}let content=fs::read_to_string(p).map_err(file_io::err)?;validate(&content)?;Ok(Some(content))}).await.map_err(file_io::err)?
}
#[tauri::command]
pub async fn slides_recover_save(app:tauri::AppHandle,window:tauri::WebviewWindow,content:String)->Result<(),String>{
 only(&window)?;validate(&content)?;tauri::async_runtime::spawn_blocking(move||{let state=app.state::<SlidesState>();let _gate=state.recovery_gate.lock().map_err(file_io::err)?;let dir=crate::toolbox::drawing_settings(&app)?.join("slides");fs::create_dir_all(&dir).map_err(file_io::err)?;file_io::atomic_write(&dir.join("recovery.json"),content.as_bytes())}).await.map_err(file_io::err)?
}

/// Use a native picker because a menu event does not carry webview user activation.
#[tauri::command]
pub async fn slides_pick_asset(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    kind: String,
) -> Result<tauri::ipc::Response, String> {
    use std::io::Read as _;
    only(&window)?;
    let (label, extensions): (&str, &[&str]) = match kind.as_str() {
        "pptx" => ("PowerPoint 课件", &["pptx"]),
        "board" => ("MathDraw 图稿", &["json"]),
        "image" => ("图片", &["png", "jpg", "jpeg", "webp", "gif"]),
        _ => return Err("不支持的导入类型".into()),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app.dialog().file().add_filter(label, extensions).blocking_pick_file() else {
            return Ok(tauri::ipc::Response::new(Vec::<u8>::new()));
        };
        let path = file.into_path().map_err(file_io::err)?;
        if !path.extension().and_then(|ext| ext.to_str())
            .is_some_and(|ext| extensions.iter().any(|allowed| ext.eq_ignore_ascii_case(allowed))) {
            return Err("请选择对应类型的文件".into());
        }
        let name = path.file_name().and_then(|name| name.to_str()).ok_or("无法识别文件名")?;
        let name_length = u16::try_from(name.len()).map_err(file_io::err)?;
        let metadata = fs::metadata(&path).map_err(file_io::err)?;
        const LIMIT: u64 = 100 * 1024 * 1024;
        if !metadata.is_file() || metadata.len() > LIMIT {
            return Err("请选择不超过 100MB 的文件".into());
        }
        // A LE u16 precedes the UTF-8 file name. The rest of the response is the file.
        let mut payload = Vec::with_capacity(2 + name.len() + metadata.len() as usize);
        payload.extend_from_slice(&name_length.to_le_bytes());
        payload.extend_from_slice(name.as_bytes());
        let read = fs::File::open(&path).map_err(file_io::err)?
            .take(LIMIT + 1).read_to_end(&mut payload).map_err(file_io::err)?;
        if read as u64 > LIMIT { return Err("文件超过 100MB".into()); }
        Ok(tauri::ipc::Response::new(payload))
    }).await.map_err(file_io::err)?
}
