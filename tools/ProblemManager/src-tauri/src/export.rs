use crate::{
    images::{code_key, code_width, matches, IMAGE_CODE},
    library::{atomic_write, basename, error, id, image_data, local_image, marker, Question, Result, Store},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use regex::{Captures, Regex};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::{LazyLock, Mutex},
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub struct ExportCache(Mutex<Option<Compiled>>);

struct Compiled {
    ticket: String,
    source: String,
    directory: tempfile::TempDir,
}

#[derive(Deserialize)]
pub struct ExportSpec {
    title: String,
    include_analysis: bool,
    include_note: bool,
    leave_solution_space: bool,
    question_ids: Vec<String>,
    gaps: HashMap<String, f64>,
    widths: HashMap<String, BTreeMap<String, Option<u32>>>,
    math: HashMap<String, String>,
    paper_annotations: Option<HashMap<String, String>>,
    #[serde(default)]
    option_rows: HashMap<String, usize>,
}

#[derive(Serialize)]
pub struct Preview {
    ticket: String,
    pages: Vec<String>,
    locations: Vec<Location>,
    pdf: Option<String>,
}

#[derive(Serialize)]
struct Location {
    index: usize,
    page: usize,
    top: f64,
}

struct Assets<'a> {
    root: &'a Path,
    work: &'a Path,
    aliases: HashMap<String, (String, PathBuf)>,
}

impl Assets<'_> {
    fn alias(&mut self, path: &str) -> Result<Option<String>> {
        let Some(source) = local_image(self.root, path) else {
            return Ok(None);
        };
        let next = self.aliases.len();
        let alias = if let Some((name, _)) = self.aliases.get(path) {
            name.clone()
        } else {
            let ext = source.extension().and_then(|s| s.to_str()).unwrap_or("png");
            let name = format!("pm-preview-image-{next}.{}", ext.to_ascii_lowercase());
            fs::copy(&source, self.work.join(&name)).map_err(error)?;
            self.aliases
                .insert(path.to_string(), (name.clone(), source));
            name
        };
        Ok(Some(alias))
    }

    fn graphic(&mut self, path: &str, percent: Option<u32>, option: bool) -> Result<Option<String>> {
        let Some(alias) = self.alias(path)? else {
            return Ok(None);
        };
        let path = format!(r"\detokenize{{{alias}}}");
        let graphic = if let Some(percent) = percent {
            let scale = percent.clamp(10, 100) as f64 / 100.0;
            let height = if option { "0.16" } else { "0.72" };
            format!(r"\PMScaledImage{{{path}}}{{{scale:.2}}}{{{height}\textheight}}")
        } else {
            let (width, height) = if option { ("0.82", "0.16") } else { ("0.68", "0.30") };
            format!(r"\includegraphics[width={width}\linewidth,height={height}\textheight,keepaspectratio]{{{path}}}")
        };
        Ok(Some(graphic))
    }

    fn image(&mut self, path: &str, caption: &str, percent: Option<u32>) -> Result<String> {
        Ok(self.graphic(path, percent, false)?
            .map(|graphic| format!(r"\par\begingroup\centering {graphic}\par {caption}\par\endgroup"))
            .unwrap_or_default())
    }
}

pub fn math_segments(text: &str) -> Vec<(bool, String)> {
    let mut result = Vec::new();
    let mut plain = String::new();
    let mut at = 0;
    while at < text.len() {
        let tail = &text[at..];
        if tail.starts_with(r"\$") {
            plain.push('$');
            at += 2;
            continue;
        }
        if tail.starts_with('$') {
            let delimiter = if tail.starts_with("$$") { "$$" } else { "$" };
            let rest = &tail[delimiter.len()..];
            let end = rest.match_indices(delimiter).map(|(i, _)| i).find(|&i| {
                delimiter == "$$"
                    || rest[..i].bytes().rev().take_while(|&b| b == b'\\').count() % 2 == 0
            });
            if let Some(end) = end {
                if !plain.is_empty() {
                    result.push((false, std::mem::take(&mut plain)));
                }
                result.push((true, rest[..end].trim().to_string()));
                at += end + delimiter.len() * 2;
                continue;
            }
            plain.push_str(tail);
            break;
        }
        let ch = tail.chars().next().unwrap();
        plain.push(ch);
        at += ch.len_utf8();
    }
    if !plain.is_empty() {
        result.push((false, plain));
    }
    result
}

fn escape(text: &str) -> String {
    text.chars()
        .map(|ch| match ch {
            '\\' => r"\textbackslash{}".to_string(),
            '~' => r"\textasciitilde{}".to_string(),
            '^' => r"\textasciicircum{}".to_string(),
            '&' | '%' | '#' | '_' | '{' | '}' | '$' => format!("\\{ch}"),
            _ => ch.to_string(),
        })
        .collect()
}

fn inline(text: &str, breaks: bool, spec: &ExportSpec) -> String {
    static NEWLINES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n(?:[ \t]*\n)*").unwrap());
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut output = String::new();
    for (math, part) in math_segments(text.trim_matches('\n')) {
        if math {
            let expression = spec.math.get(&part).unwrap_or(&part);
            if expression.is_empty() {
                continue;
            }
            output.push('$');
            output.push_str(expression);
            output.push('$');
        } else {
            let text = part
                .split('@')
                .map(escape)
                .collect::<Vec<_>>()
                .join(r"\underline{\hspace{4em}}");
            let fragment = NEWLINES.replace_all(&text, |c: &regex::Captures<'_>| {
                if !breaks {
                    " "
                } else if c[0].len() > 1 {
                    r"\par "
                } else {
                    r"\\ "
                }
            });
            output.push_str(&fragment);
        }
    }
    output.trim().to_string()
}

fn image_width(q: &Question, spec: &ExportSpec, path: &str, code: Option<&Captures<'_>>) -> Option<u32> {
    let key = marker(path);
    spec.widths
        .get(&q.id)
        .and_then(|widths| widths.get(&key))
        .copied()
        .or_else(|| code.and_then(code_width))
        .unwrap_or_else(|| {
            q.image_widths.get(&key)
                .or_else(|| q.image_widths.get(&format!("[[image:{}]]", basename(path))))
                .copied()
        })
}

fn choice(
    question: &Question,
    spec: &ExportSpec,
    assets: &mut Assets<'_>,
    used: &mut HashSet<String>,
) -> Result<String> {
    let mut values = Vec::new();
    let mut has_images = false;
    for (text, label) in question.options.iter().zip('A'..='F') {
        if text.trim().is_empty() {
            continue;
        }
        let mut value = String::new();
        let mut offset = 0;
        for code in IMAGE_CODE.captures_iter(text) {
            let Some(path) = question.image_paths.iter().find(|p| matches(code_key(&code), p)) else { continue };
            let whole = code.get(0).unwrap();
            value.push_str(&inline(&text[offset..whole.start()], false, spec));
            if let Some(graphic) = assets.graphic(path, image_width(question, spec, path, Some(&code)), true)? {
                value.push_str(&graphic);
                has_images = true;
            }
            used.insert(path.clone());
            offset = whole.end();
        }
        value.push_str(&inline(&text[offset..], false, spec));
        values.push((label, value));
    }
    let count = values.len();
    if count == 0 {
        return Ok(String::new());
    }
    if let Some(&rows) = spec.option_rows.get(&question.id).filter(|&&rows| (1..=count).contains(&rows)) {
        return Ok(option_table(&values, rows));
    }
    if count == 1 || has_images {
        return Ok(option_table(&values, count.div_ceil(2)));
    }
    let measure = values.iter().map(|(_, value)| format!(r"\PMMeasureOption{{{value}}}")).collect::<String>();
    Ok(format!(
        "\\PMChooseOptions{{{count}}}{{{}}}{{{measure}}}{{%\n{}\n}}{{%\n{}\n}}{{%\n{}\n}}",
        count.div_ceil(2), option_table(&values, 1), option_table(&values, 2), option_table(&values, count)
    ))
}

fn option_table(values: &[(char, String)], rows: usize) -> String {
    let columns = values.len().div_ceil(rows);
    let mut offset = 0;
    let lines = (0..rows).map(|row| {
        let size = values.len() / rows + usize::from(row < values.len() % rows);
        let cells = values[offset..offset + size].iter()
            .map(|(label, value)| format!(r"\PMOptionCell{{{label}}}{{{value}}}"))
            .collect::<Vec<_>>()
            .join(" & ");
        offset += size;
        cells
    }).collect::<Vec<_>>().join(" \\\\\n");
    format!("\\PMOptionTable{{{columns}}}{{%\n{lines}\n}}")
}

fn question_source(
    q: &Question,
    index: usize,
    spec: &ExportSpec,
    assets: &mut Assets<'_>,
) -> Result<String> {
    let mut output = Vec::new();
    let long_answer = q.question_type == "解答题";
    let lines = (q.stem.chars().count() / 55 + 2).clamp(3, 5);
    let kind_prefix = if q.question_type == "多选题" {
        "（多选）"
    } else {
        ""
    };
    let annotation = spec.paper_annotations.as_ref().and_then(|items| items.get(&q.id));
    let prefix = format!("{}{kind_prefix}", annotation.map(|text| escape(text)).unwrap_or_default());
    output.push(format!(
        r"\Needspace{{\dimexpr {lines}\baselineskip\relax}}"
    ));
    let mut used = HashSet::new();
    let mut offset = 0;
    let mut first = true;
    static SUBQUESTION: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?m)^[ \t\x{3000}]*(?:[（(](?:[0-9０-９]+|[ivxlIVXL]+|[一二三四五六七八九十]+)[）)]|[①②③④⑤⑥⑦⑧⑨⑩])").unwrap()
    });
    let mut emit_stem = |output: &mut Vec<String>, text: &str| {
        let markers = if long_answer {
            SUBQUESTION.find_iter(text).map(|label| label.start()).collect::<Vec<_>>()
        } else {
            Vec::new()
        };
        let sections = std::iter::once(0)
            .chain(markers.iter().copied())
            .zip(markers.iter().copied().chain([text.len()]));
        for (part, (start, end)) in sections.enumerate() {
            let content = inline(&text[start..end], false, spec);
            if content.is_empty() && (!first || !markers.is_empty()) {
                continue;
            }
            if first {
                let command = if long_answer { "PMAnswerQuestion" } else { "PMQuestionLine" };
                let first_text = if prefix.is_empty() { &content } else { &prefix };
                let spacing = if first_text.starts_with(['（', '(']) { "[0]" } else { "" };
                output.push(format!(r"\{command}{spacing}{{{index}}}{{{prefix}}}{{{content}}}"));
                first = false;
            } else {
                let command = match (long_answer, part > 0) {
                    (true, true) => "PMSubquestion",
                    (true, false) => "PMAnswerContinuation",
                    (false, _) => "PMQuestionContinuation",
                };
                output.push(format!(r"\{command}{{{content}}}"));
            }
        }
    };
    let stem = q.stem.replace("\r\n", "\n").replace('\r', "\n");
    for code in IMAGE_CODE.captures_iter(&stem) {
        let Some(path) = q.image_paths.iter().find(|p| matches(code_key(&code), p)) else { continue };
        let whole = code.get(0).unwrap();
        emit_stem(&mut output, &stem[offset..whole.start()]);
        output.push(assets.image(path, "", image_width(q, spec, path, Some(&code)))?);
        offset = whole.end();
        used.insert(path.clone());
    }
    emit_stem(&mut output, &stem[offset..]);
    let options = if matches!(q.question_type.as_str(), "单选题" | "多选题") {
        choice(q, spec, assets, &mut used)?
    } else {
        String::new()
    };
    for (i, path) in q.image_paths.iter().enumerate().filter(|(_, path)| !used.contains(*path)) {
        let suffix = if q.image_paths.len() > 1 {
            format!("（{}）", i + 1)
        } else {
            String::new()
        };
        output.push(assets.image(
            path,
            &format!("第{index}题图{suffix}"),
            image_width(q, spec, path, None),
        )?);
    }
    output.push(options);
    if spec.include_analysis {
        let mut lines = vec![String::new()];
        for (math, text) in math_segments(&q.answer.replace("\r\n", "\n").replace('\r', "\n")) {
            if math {
                lines.last_mut().unwrap().push_str(&format!("${text}$"));
            } else {
                let mut parts = text.split('\n');
                lines.last_mut().unwrap().push_str(parts.next().unwrap());
                lines.extend(parts.map(str::to_string));
            }
        }
        let mut lines = lines
            .iter()
            .map(|line| inline(line, false, spec))
            .filter(|line| !line.is_empty());
        let proof = q.question_type == "定理证明";
        let answer = lines.next();
        if !proof || answer.is_some() {
            output.push(format!(r"\PMAnswerFirst{{{}}}", answer.unwrap_or_default()));
        }
        output.extend(lines.map(|line| format!(r"\PMAnswerParagraph{{{line}}}")));
        let mut first = true;
        let mut offset = 0;
        let mut used = Vec::new();
        let mut add_text = |out: &mut Vec<String>, part: &str| {
            if !part.trim().is_empty() {
                let text = inline(part, true, spec);
                out.push(if first {
                    let label = if proof { "证明" } else { "解析" };
                    format!(r"\PMLabelLine{{{label}}}{{{text}}}")
                } else {
                    format!(r"{text}\par")
                });
                first = false;
            }
        };
        for code in IMAGE_CODE.captures_iter(&q.analysis) {
            let whole = code.get(0).unwrap();
            add_text(&mut output, &q.analysis[offset..whole.start()]);
            offset = whole.end();
            if let Some(path) = q
                .analysis_image_paths
                .iter()
                .find(|path| matches(code_key(&code), path))
            {
                used.push(path);
                output.push(assets.image(path, "", image_width(q, spec, path, Some(&code)))?);
            }
        }
        add_text(&mut output, &q.analysis[offset..]);
        for path in &q.analysis_image_paths {
            if !used.contains(&path) {
                output.push(assets.image(path, "", image_width(q, spec, path, None))?);
            }
        }
    }
    if spec.include_note {
        output.push(format!(
            r"\PMLabelLine{{备注}}{{{}}}",
            inline(&q.note, true, spec)
        ));
    }
    if spec.leave_solution_space && q.question_type == "解答题" {
        output.push(r"\PMSolutionBlank".into());
    }
    Ok(output
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

fn executable(name: &str) -> PathBuf {
    let candidates = std::env::var_os("PATH")
        .into_iter()
        .flat_map(|paths| std::env::split_paths(&paths).collect::<Vec<_>>())
        .chain(["/Library/TeX/texbin", "/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    let filename = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    candidates
        .map(|p| p.join(&filename))
        .find(|p| p.is_file())
        .unwrap_or_else(|| PathBuf::from(filename))
}

fn run(name: &str, work: &Path, args: &[&str]) -> Result<()> {
    let executable = executable(name);
    let mut command = Command::new(&executable);
    command
        .current_dir(work)
        .args(args)
        .env("openin_any", "p")
        .env("openout_any", "p");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let output = command
        .output()
        .map_err(|e| format!("无法启动 {name}，请检查 TeX 工具是否已安装。{e}"))?;
    if !output.status.success() {
        let log = format!(
            "{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        let detail = log
            .lines()
            .rev()
            .take(36)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect::<Vec<_>>()
            .join("\n");
        return Err(format!("{name} 编译失败\n{detail}"));
    }
    Ok(())
}

fn render_pages(work: &Path) -> Vec<String> {
    // A4 at 216 DPI covers the 800 CSS-pixel preview on a 2× display.
    const PREVIEW_DPI: &str = "216";
    let resolution = format!("-r{PREVIEW_DPI}");
    let args = [
        "-dSAFER",
        "-dBATCH",
        "-dNOPAUSE",
        "-sDEVICE=png16m",
        "-dTextAlphaBits=4",
        "-dGraphicsAlphaBits=4",
        &resolution,
        "-sOutputFile=page-%03d.png",
        "paper.pdf",
    ];
    let rasterized = ["gs", "gswin64c", "gswin32c"]
        .iter()
        .any(|name| run(name, work, &args).is_ok())
        || run(
            "pdftoppm",
            work,
            &["-r", PREVIEW_DPI, "-png", "paper.pdf", "page"],
        )
        .is_ok();
    if !rasterized {
        return Vec::new();
    }
    let mut pages = fs::read_dir(work)
        .into_iter()
        .flatten()
        .flatten()
        .map(|f| f.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("page-") && n.ends_with(".png"))
        })
        .collect::<Vec<_>>();
    pages.sort_by_key(|p| {
        p.file_stem().unwrap().to_string_lossy()[5..]
            .parse::<usize>()
            .unwrap_or(0)
    });
    pages
        .iter()
        .filter_map(|page| image_data(page).ok())
        .collect()
}

fn compile(root: &Path, questions: &[Question], spec: &ExportSpec) -> Result<(Compiled, Preview)> {
    let directory = tempfile::tempdir().map_err(error)?;
    let work = directory.path();
    let mut assets = Assets {
        root,
        work,
        aliases: HashMap::new(),
    };
    let title = if spec.title.trim().is_empty() {
        "高中数学题目"
    } else {
        spec.title.trim()
    };
    let mut body = vec![format!("\\begin{{center}}\n{{\\PMTitleCJK\\bfseries\\fontsize{{22pt}}{{28pt}}\\selectfont {}}}\n\\end{{center}}", escape(title))];
    for (index, question) in questions.iter().enumerate() {
        body.push(question_source(question, index + 1, spec, &mut assets)?);
        let gap = spec
            .gaps
            .get(&question.id)
            .copied()
            .unwrap_or(0.0)
            .clamp(0.0, 250.0);
        if index + 1 < questions.len() && gap > 0.0 {
            body.push(format!("\\par\\vspace{{{gap:.2}mm}}"));
        }
    }
    let preamble = include_str!("preamble.tex");
    let source = format!(
        "{preamble}\n\\begin{{document}}\n{}\n\\end{{document}}\n",
        body.join("\n\n")
    );
    fs::write(work.join("paper.tex"), &source).map_err(error)?;
    run(
        "xelatex",
        work,
        &[
            "-no-pdf",
            "-no-shell-escape",
            "-interaction=nonstopmode",
            "-halt-on-error",
            "-file-line-error",
            "paper.tex",
        ],
    )?;
    run("xdvipdfmx", work, &["-o", "paper.pdf", "paper.xdv"])?;
    let aux = fs::read_to_string(work.join("paper.aux")).map_err(error)?;
    let labels = Regex::new(r"pm-pos-(\d+)\}\{\\posx\{\d+\}\\posy\{(\d+)\}\\abspage\{(\d+)\}")
        .map_err(error)?;
    let locations = labels
        .captures_iter(&aux)
        .filter_map(|c| {
            let index: usize = c[1].parse().ok()?;
            let y: f64 = c[2].parse().ok()?;
            let page: usize = c[3].parse().ok()?;
            let top = (1.0 - y / (297.0 * 72.27 / 25.4 * 65536.0) - 0.015).clamp(0.0, 1.0);
            Some(Location {
                index: index.checked_sub(1)?,
                page: page.checked_sub(1)?,
                top,
            })
        })
        .collect();
    let pages = render_pages(work);
    let pdf = if pages.is_empty() {
        Some(STANDARD.encode(fs::read(work.join("paper.pdf")).map_err(error)?))
    } else {
        None
    };
    let ticket = id();
    let mut final_source = source;
    for (alias, original) in assets.aliases.values() {
        let destination = original.to_string_lossy().replace('\\', "/");
        final_source = final_source.replace(&format!("{{{alias}}}"), &format!("{{{destination}}}"));
    }
    Ok((
        Compiled {
            ticket: ticket.clone(),
            source: final_source,
            directory,
        },
        Preview {
            ticket,
            pages,
            locations,
            pdf,
        },
    ))
}

#[tauri::command]
pub async fn render_export(app: AppHandle, spec: ExportSpec) -> Result<Preview> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<Store>();
        let paper_export = spec.paper_annotations.is_some();
        let _lock = if paper_export {
            store.lock_file(".papers.lock")?
        } else {
            store.lock()?
        };
        let (root, questions) = if paper_export {
            let root = store.root.join("papers");
            let questions = crate::papers::export_questions(&root, &spec.question_ids)?;
            (root, questions)
        } else {
            let library = store.snapshot()?.library;
            let questions = spec
                .question_ids
                .iter()
                .map(|id| {
                    library
                        .questions
                        .iter()
                        .find(|q| &q.id == id)
                        .cloned()
                        .ok_or("预览中的题目已不存在")
                })
                .collect::<std::result::Result<Vec<_>, _>>()?;
            (store.root.clone(), questions)
        };
        if questions.is_empty() {
            return Err("试题篮为空".into());
        }
        let (compiled, preview) = compile(&root, &questions, &spec)?;
        *app.state::<ExportCache>().0.lock().map_err(error)? = Some(compiled);
        Ok(preview)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub fn clear_export(cache: State<'_, ExportCache>) -> Result<()> {
    *cache.0.lock().map_err(error)? = None;
    Ok(())
}

#[tauri::command]
pub async fn save_export(app: AppHandle, ticket: String, name: String) -> Result<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app
            .dialog()
            .file()
            .set_title("导出 LaTeX 与 PDF")
            .add_filter("LaTeX", &["tex"])
            .set_file_name(format!("{name}.tex"))
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let target = file.into_path().map_err(error)?.with_extension("tex");
        let cache = app.state::<ExportCache>();
        let cached = cache.0.lock().map_err(error)?;
        let compiled = cached
            .as_ref()
            .filter(|c| c.ticket == ticket)
            .ok_or("排版已经更新，请使用当前预览导出")?;
        let pdf = fs::read(compiled.directory.path().join("paper.pdf")).map_err(error)?;
        atomic_write(&target, compiled.source.as_bytes())?;
        atomic_write(&target.with_extension("pdf"), &pdf)?;
        Ok(Some(target.display().to_string()))
    })
    .await
    .map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_paper_metadata_after_the_export_number() {
        let root = tempfile::tempdir().unwrap();
        let mut assets = Assets { root: root.path(), work: root.path(), aliases: HashMap::new() };
        let question = Question { id: "a".into(), stem: "题干".into(), ..Question::default() };
        let mut spec: ExportSpec = serde_json::from_value(serde_json::json!({
            "title":"组卷","include_analysis":false,"include_note":false,"leave_solution_space":false,
            "question_ids":["a"],"gaps":{},"widths":{},"math":{}
        })).unwrap();
        assert!(question_source(&question, 1, &spec, &mut assets).unwrap()
            .contains(r"\PMQuestionLine{1}{}{题干}"));
        spec.paper_annotations = Some(HashMap::from([("a".into(), "（2026杭州一模·12题·4分33秒·2分）".into())]));
        assert!(question_source(&question, 1, &spec, &mut assets).unwrap()
            .contains(r"\PMQuestionLine[0]{1}{（2026杭州一模·12题·4分33秒·2分）}{题干}"));
    }

    #[test]
    fn removes_source_line_breaks_and_preserves_subquestions() {
        let root = tempfile::tempdir().unwrap();
        let mut assets = Assets { root: root.path(), work: root.path(), aliases: HashMap::new() };
        let question = Question {
            question_type: "解答题".into(),
            stem: "（13分）\n\n已知 $f(x)=x$。\n（1）求它的值域。\n继续说明。\n\n（2）证明。".into(),
            ..Question::default()
        };
        let spec = serde_json::from_value(serde_json::json!({
            "title":"组卷","include_analysis":false,"include_note":false,"leave_solution_space":false,
            "question_ids":[],"gaps":{},"widths":{},"math":{}
        })).unwrap();
        let source = question_source(&question, 1, &spec, &mut assets).unwrap();
        assert!(source.contains(r"\PMAnswerQuestion[0]{1}{}{（13分） 已知 $f(x)=x$。}"));
        assert!(source.contains(r"\PMSubquestion{（1）求它的值域。 继续说明。}"));
        assert!(source.contains(r"\PMSubquestion{（2）证明。}"));
    }

    #[test]
    fn lays_out_exactly_the_requested_number_of_option_rows() {
        let values = [('A', "甲".into()), ('B', "乙".into()), ('C', "丙".into()), ('D', "丁".into())];
        let table = option_table(&values, 3);
        assert!(table.starts_with(r"\PMOptionTable{2}"));
        assert_eq!(table.matches(r"\\").count(), 2);
        assert!(table.contains(r"\PMOptionCell{A}{甲} & \PMOptionCell{B}{乙}"));
    }

    #[test]
    #[ignore = "requires local XeLaTeX"]
    fn builds_preview_and_pdf_with_figures_and_question_positions() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("images")).unwrap();
        fs::write(
            root.path().join("images/demo.png"),
            include_bytes!("../icons/icon.png"),
        )
        .unwrap();
        let questions = serde_json::from_value::<Vec<Question>>(serde_json::json!([
            {"id":"a","question_type":"单选题","stem":"函数 $x^2$ 的值为 @。","options":["$1$","$2$","$3$","$4$"],"image_paths":["images/demo.png"],
            "answer":"A","analysis":"第一段。\n\n第二段。","note":"测试备注"},
            {"id":"b","question_type":"解答题","stem":"求解方程 $x^2=4$。"},
            {"id":"c","question_type":"单选题","stem":"选择对应的图象。", "options":["$1$","[[image:demo.png|width=50%]]","$3$","$4$"],"image_paths":["images/demo.png"]}
        ])).unwrap();
        let spec = serde_json::from_value(serde_json::json!({
            "title":"试卷","include_analysis":true,"include_note":true,"leave_solution_space":true,
            "question_ids":["a","b","c"],"gaps":{"a":12},"widths":{},"math":{}
        }))
        .unwrap();
        let (compiled, preview) = compile(root.path(), &questions, &spec).unwrap();
        assert_eq!(preview.locations.len(), 3);
        assert_eq!(preview.locations[0].index, 0);
        assert!(
            preview.locations[0].top < preview.locations[1].top
                || preview.locations[0].page < preview.locations[1].page
        );
        assert!(fs::read(compiled.directory.path().join("paper.pdf"))
            .unwrap()
            .starts_with(b"%PDF-"));
        assert!(compiled.source.contains("images/demo.png"));
        assert!(compiled.source.contains("12.00mm"));
        assert!(compiled.source.contains(r"\PMOptionCell{B}{\PMScaledImage"));
        assert!(compiled.source.contains(r"}{0.50}{0.16\textheight}"));
        assert!(!compiled.source.contains("第3题图"));
        assert!(compiled.source.contains(r"}\par 第1题图"));
        assert!(!compiled.source.contains(r"}\\par 第1题图"));
        if let Some(page) = preview.pages.first() {
            let png = STANDARD.decode(page.split_once(',').unwrap().1).unwrap();
            let width = u32::from_be_bytes(png[16..20].try_into().unwrap());
            assert!(width >= 1600, "preview should be sharp on a 2× display");
        }
        assert!(!preview.pages.is_empty() || preview.pdf.is_some());
    }
}
