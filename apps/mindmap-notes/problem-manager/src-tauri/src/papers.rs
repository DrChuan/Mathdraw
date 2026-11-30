use crate::library::{atomic_write, error, image_data, local_image, Question, Result, Store};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
};
use tauri::State;

#[derive(Deserialize, Serialize)]
pub struct Paper {
    id: String,
    title: String,
    year: u16,
    region: String,
    kind: String,
    source_file: String,
    rows: Vec<PaperRow>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    review: Option<PaperReview>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    review_history: Vec<PaperReview>,
}

#[derive(Deserialize, Serialize)]
pub struct PaperReview {
    done: bool,
    completed_on: String,
    max_score: f64,
    ideal_score: Option<f64>,
    questions: HashMap<u16, QuestionReview>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    training_id: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct QuestionReview {
    deduction: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    nontechnical_loss: Option<f64>,
    note: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    elapsed_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    bad_question: bool,
}

#[derive(Deserialize, Serialize)]
struct PaperRow {
    number: u16,
    section: String,
    question: Question,
}

fn read_catalog(root: &Path) -> Result<Vec<Paper>> {
    serde_json::from_slice(&fs::read(root.join("catalog.json")).map_err(error)?).map_err(error)
}

#[tauri::command]
pub async fn load_papers(store: State<'_, Store>) -> Result<Vec<Paper>> {
    let _lock = store.lock_file(".papers.lock")?;
    let root = store.root.join("papers");
    let existing = root.join("catalog.json").is_file();
    let mut papers = if existing {
        read_catalog(&root)?
    } else {
        Vec::new()
    };
    let mut corrected = false;
    for paper in &mut papers {
        if paper.kind == "mock"
            && paper.year == 2027
            && matches!(
                paper.source_file.as_str(),
                "无锡市2027届高三期中考试_数学.tex"
                    | "浙江省卓越计划新高三选拔_数学.tex"
                    | "温州一模_数学.tex"
            )
        {
            paper.year = 2026;
            corrected = true;
        }
    }
    let seed = store.source.join("papers");
    if !seed.join("catalog.json").is_file() {
        return if existing {
            Ok(papers)
        } else {
            Err("当前安装没有找到套卷资料。请从项目目录启动题库。".into())
        };
    }
    let mut by_id: HashMap<_, _> = papers
        .iter_mut()
        .map(|paper| (paper.id.clone(), paper))
        .collect();
    let mut incoming = Vec::new();
    for mut source in read_catalog(&seed)? {
        if let Some(paper) = by_id.get_mut(&source.id) {
            if paper.review.is_none() && source.review.is_some() {
                paper.review = source.review.take();
                corrected = true;
            }
        } else {
            incoming.push(source);
        }
    }
    if existing && incoming.is_empty() && !corrected {
        return Ok(papers);
    }
    let paths: HashSet<_> = incoming
        .iter()
        .flat_map(|p| &p.rows)
        .flat_map(|r| r.question.images())
        .collect();
    for path in paths {
        let input = local_image(&seed, path).ok_or_else(|| format!("套卷配图缺失：{path}"))?;
        atomic_write(&root.join(path), &fs::read(input).map_err(error)?)?;
    }
    papers.extend(incoming);
    atomic_write(
        &root.join("catalog.json"),
        &serde_json::to_vec(&papers).map_err(error)?,
    )?;
    Ok(papers)
}

#[tauri::command]
pub fn save_paper_review(
    store: State<'_, Store>,
    paper_id: String,
    mut review: PaperReview,
) -> Result<Paper> {
    let _lock = store.lock_file(".papers.lock")?;
    let root = store.root.join("papers");
    let mut papers = if root.join("catalog.json").is_file() {
        read_catalog(&root)?
    } else {
        Vec::new()
    };
    let index = match papers.iter().position(|paper| paper.id == paper_id) {
        Some(index) => index,
        None if review.training_id.as_ref().is_some_and(|id| {
            id.len() == 32
                && id.bytes().all(|b| b.is_ascii_hexdigit())
                && paper_id == format!("training-{id}")
        }) =>
        {
            papers.push(Paper {
                id: paper_id,
                title: format!("自由训练 · {}", review.completed_on),
                year: review
                    .completed_on
                    .get(..4)
                    .and_then(|year| year.parse().ok())
                    .unwrap_or(0),
                region: String::new(),
                kind: "training".into(),
                source_file: String::new(),
                rows: (1..=19)
                    .map(|number| {
                        let mut question = Question::default();
                        question.question_type = match number {
                            1..=8 => "单选题",
                            9..=11 => "多选题",
                            12..=14 => "填空题",
                            _ => "解答题",
                        }
                        .into();
                        PaperRow {
                            number,
                            section: String::new(),
                            question,
                        }
                    })
                    .collect(),
                review: None,
                review_history: Vec::new(),
            });
            papers.len() - 1
        }
        None => return Err("找不到试卷".into()),
    };
    let paper = &mut papers[index];
    if review.training_id.is_some() && (!review.done || review.completed_on.is_empty()) {
        return Err("请填写训练完成日期".into());
    }
    if let Some(training_id) = &review.training_id {
        if paper
            .review_history
            .iter()
            .any(|previous| previous.training_id.as_ref() == Some(training_id))
        {
            return Err("该次训练已保存，可在历次记录中查看".into());
        }
    }
    let date_valid = review.completed_on.is_empty()
        || chrono::NaiveDate::parse_from_str(&review.completed_on, "%Y-%m-%d").is_ok();
    if !date_valid || !review.max_score.is_finite() || review.max_score <= 0.0 {
        return Err("请检查完成日期和满分".into());
    }
    let mut deducted = 0.0;
    let mut nontechnical = 0.0;
    let mut elapsed_ms = 0_u64;
    for (number, item) in &review.questions {
        if !paper.rows.iter().any(|row| row.number == *number)
            || item
                .deduction
                .is_some_and(|score| !score.is_finite() || score < 0.0)
        {
            return Err("请检查题号和扣分".into());
        }
        elapsed_ms = elapsed_ms.saturating_add(item.elapsed_ms.unwrap_or(0));
        let avoidable = checked_nontechnical_loss(item)?;
        if !item.bad_question {
            nontechnical += avoidable;
            deducted += item.deduction.unwrap_or(0.0);
        }
    }
    if elapsed_ms > 2 * 60 * 60 * 1000 {
        return Err("单题耗时合计不能超过两小时".into());
    }
    if deducted > review.max_score + 1e-9 {
        return Err("扣分合计不能超过试卷满分".into());
    }
    review.ideal_score = Some(review.max_score - deducted + nontechnical);
    let new_training = review.training_id.is_some()
        && paper
            .review
            .as_ref()
            .is_some_and(|previous| previous.training_id != review.training_id);
    if let Some(previous) = paper.review.replace(review) {
        if new_training {
            paper.review_history.push(previous);
        }
    }
    atomic_write(
        &root.join("catalog.json"),
        &serde_json::to_vec(&papers).map_err(error)?,
    )?;
    Ok(papers.swap_remove(index))
}

#[tauri::command]
pub fn save_paper_question(
    store: State<'_, Store>,
    question: Question,
    images: HashMap<String, String>,
) -> Result<()> {
    let _lock = store.lock_file(".papers.lock")?;
    let root = store.root.join("papers");
    let mut papers = read_catalog(&root)?;
    let current = papers
        .iter_mut()
        .flat_map(|p| &mut p.rows)
        .map(|r| &mut r.question)
        .find(|q| q.id == question.id)
        .ok_or("找不到要编辑的套卷题目")?;
    if question.stem.trim().is_empty()
        || !matches!(
            question.question_type.as_str(),
            "单选题" | "多选题" | "填空题" | "解答题"
        )
    {
        return Err("请填写题干并选择有效题型".into());
    }
    let mut staged = Vec::new();
    for path in question.images().collect::<HashSet<_>>() {
        if !valid_image_path(path) {
            return Err("套卷配图路径无效".into());
        }
        if local_image(&root, path).is_some() {
            continue;
        }
        let payload = images
            .get(path)
            .and_then(|data| data.strip_prefix("data:image/png;base64,"))
            .ok_or("套卷配图缺失或格式无效")?;
        if payload.len() > 24 * 1024 * 1024 {
            return Err("配图过大".into());
        }
        let bytes = STANDARD.decode(payload).map_err(error)?;
        if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err("配图格式无效".into());
        }
        staged.push((root.join(path), bytes));
    }
    current.image_paths = question.image_paths;
    current.analysis_image_paths = question.analysis_image_paths;
    current.image_path = current.image_paths.first().cloned().unwrap_or_default();
    current.stem = question.stem;
    current.question_type = question.question_type;
    current.options = question.options;
    current.answer = question.answer;
    current.analysis = question.analysis;
    let catalog = serde_json::to_vec(&papers).map_err(error)?;
    let mut created = Vec::new();
    let result = (|| {
        for (path, bytes) in staged {
            atomic_write(&path, &bytes)?;
            created.push(path);
        }
        atomic_write(&root.join("catalog.json"), &catalog)
    })();
    if result.is_err() {
        for path in created {
            let _ = fs::remove_file(path);
        }
    }
    result
}

fn valid_image_path(path: &str) -> bool {
    path.strip_prefix("images/paper-")
        .and_then(|s| s.strip_suffix(".png"))
        .is_some_and(|s| s.len() == 24 && s.bytes().all(|b| b.is_ascii_hexdigit()))
}

#[tauri::command]
pub async fn read_paper_image(store: State<'_, Store>, path: String) -> Result<String> {
    if !valid_image_path(&path) {
        return Err("套卷配图路径无效".into());
    }
    image_data(&local_image(&store.root.join("papers"), &path).ok_or("找不到套卷配图")?)
}

fn checked_nontechnical_loss(item: &QuestionReview) -> Result<f64> {
    let loss = item.nontechnical_loss.unwrap_or(0.0);
    if !loss.is_finite() || loss < 0.0 || loss > item.deduction.unwrap_or(0.0) {
        return Err("每题非技术性失分必须在 0 与该题扣分之间".into());
    }
    Ok(loss)
}

#[cfg(test)]
mod review_tests {
    use super::*;
    #[test]
    fn validates_per_question_nontechnical_loss() {
        for (deduction, loss, valid) in [
            (Some(5.0), Some(5.0), true),
            (Some(5.0), Some(2.5), true),
            (Some(5.0), Some(6.0), false),
            (Some(5.0), Some(-1.0), false),
            (None, Some(1.0), false),
            (None, Some(0.0), true),
            (Some(5.0), None, true),
            (Some(5.0), Some(f64::NAN), false),
        ] {
            let item = QuestionReview {
                deduction,
                nontechnical_loss: loss,
                elapsed_ms: None,
                bad_question: false,
                note: String::new(),
            };
            assert_eq!(checked_nontechnical_loss(&item).is_ok(), valid);
        }
    }
    #[test]
    fn reads_old_reviews_without_per_question_loss() {
        let item: QuestionReview =
            serde_json::from_str(r#"{"deduction":5,"note":"旧记录"}"#).unwrap();
        assert_eq!(checked_nontechnical_loss(&item).unwrap(), 0.0);
        assert_eq!(item.elapsed_ms, None);
        assert!(!item.bad_question);
    }
}
