use crate::library::{atomic_write, default_knowledge_paths, error, image_data, local_image, Question, Result, Store};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    created_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    updated_at: Option<String>,
    rows: Vec<PaperRow>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    review: Option<PaperReview>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    review_history: Vec<PaperReview>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    trashed: bool,
}

impl Paper {
    fn active(&self) -> bool {
        !self.trashed && self.kind != "deleted"
    }

    fn into_tombstone(self) -> Self {
        Self {
            id: self.id,
            kind: "deleted".into(),
            title: String::new(),
            year: 0,
            region: String::new(),
            source_file: String::new(),
            created_at: None,
            updated_at: None,
            rows: Vec::new(),
            review: None,
            review_history: Vec::new(),
            trashed: false,
        }
    }
}

#[derive(Deserialize, Serialize)]
pub struct PaperReview {
    done: bool,
    completed_on: String,
    max_score: f64,
    ideal_score: Option<f64>,
    questions: BTreeMap<u16, QuestionReview>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    training_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    timing: Option<Vec<QuestionTiming>>,
}

#[derive(Deserialize, Serialize)]
struct QuestionTiming {
    number: u16,
    end_ms: u64,
}

const CLOUD_SEED_BASE: &str = ".cloud-seed-baseline";
const TRAINING_DRAFT_FILE: &str = "paper-training-draft.json";
const TRAINING_LIMIT_MS: u64 = 2 * 60 * 60 * 1000;

#[derive(Deserialize, Serialize)]
pub struct TrainingDraft {
    id: String,
    paper_id: String,
    title: String,
    elapsed_ms: u64,
    timeline: Vec<QuestionTiming>,
    finished: bool,
}

fn read_training_draft(root: &Path) -> Result<Option<TrainingDraft>> {
    match fs::read(root.join(TRAINING_DRAFT_FILE)) {
        Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(error),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(error(e)),
    }
}

#[tauri::command]
pub fn load_training_draft(store: State<'_, Store>) -> Result<Option<TrainingDraft>> {
    let _lock = store.lock_file(".training.lock")?;
    load_training_draft_at(&store.root)
}

fn load_training_draft_at(root: &Path) -> Result<Option<TrainingDraft>> {
    let Some(draft) = read_training_draft(root)? else { return Ok(None); };
    let papers = root.join("papers");
    if papers.join("catalog.json").is_file() && read_catalog(&papers)?.iter().any(|paper| {
        paper.review.iter().chain(&paper.review_history)
            .any(|review| review.training_id.as_deref() == Some(draft.id.as_str()))
    }) {
        fs::remove_file(root.join(TRAINING_DRAFT_FILE)).map_err(error)?;
        return Ok(None);
    }
    Ok(Some(draft))
}

#[tauri::command]
pub fn save_training_draft(store: State<'_, Store>, id: String, draft: Option<TrainingDraft>) -> Result<()> {
    let _lock = store.lock_file(".training.lock")?;
    save_training_draft_at(&store.root, &id, draft)
}

fn save_training_draft_at(root: &Path, id: &str, draft: Option<TrainingDraft>) -> Result<()> {
    let existing = read_training_draft(root)?;
    let file = root.join(TRAINING_DRAFT_FILE);
    let Some(draft) = draft else {
        if existing.is_some_and(|previous| previous.id == id) {
            fs::remove_file(file).map_err(error)?;
        }
        return Ok(());
    };
    if existing.is_some_and(|previous| previous.id != id) {
        return Err("已有另一份训练草稿，请重新打开试卷库后恢复。".into());
    }
    if draft.id != id || id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit())
        || draft.title.trim().is_empty() || draft.elapsed_ms > TRAINING_LIMIT_MS
        || draft.timeline.iter().any(|segment| segment.number == 0 || segment.end_ms == 0 || segment.end_ms > draft.elapsed_ms)
        || draft.timeline.windows(2).any(|pair| pair[0].end_ms >= pair[1].end_ms)
    {
        return Err("训练进度格式无效。".into());
    }
    atomic_write(&file, &serde_json::to_vec(&draft).map_err(error)?)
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

impl QuestionReview {
    fn has_record(&self) -> bool {
        self.deduction.is_some_and(|score| score != 0.0)
            || self.nontechnical_loss.is_some_and(|score| score != 0.0)
            || !self.note.trim().is_empty()
            || self.elapsed_ms.is_some_and(|time| time != 0)
            || self.bad_question
    }
}

#[derive(Deserialize, Serialize)]
struct PaperRow {
    number: u16,
    section: String,
    question: Question,
}

fn read_catalog(root: &Path) -> Result<Vec<Paper>> {
    let mut papers: Vec<Paper> =
        serde_json::from_slice(&fs::read(root.join("catalog.json")).map_err(error)?).map_err(error)?;
    for row in papers.iter_mut().flat_map(|paper| &mut paper.rows) {
        row.question.knowledge_tags.retain(|tag| default_knowledge_paths().contains(tag));
    }
    Ok(papers)
}

pub(crate) fn export_questions(root: &Path, ids: &[String]) -> Result<Vec<Question>> {
    let questions: HashMap<_, _> = read_catalog(root)?
        .into_iter()
        .filter(|paper| paper.active() && paper.kind != "training")
        .flat_map(|paper| paper.rows)
        .filter(|row| !row.question.stem.trim().is_empty())
        .map(|row| (row.question.id.clone(), row.question))
        .collect();
    ids.iter()
        .map(|id| questions.get(id).cloned().ok_or_else(|| "组卷中的题目已不可用，请重新选择".into()))
        .collect()
}

#[tauri::command]
pub async fn load_papers(store: State<'_, Store>) -> Result<Vec<Paper>> {
    let _lock = store.lock_file(".papers.lock")?;
    load_papers_at(&store.root.join("papers"), &store.source.join("papers")).map(|papers| {
        papers
            .into_iter()
            .filter(|paper| paper.kind != "deleted")
            .collect()
    })
}

fn load_papers_at(root: &Path, seed: &Path) -> Result<Vec<Paper>> {
    let existing = root.join("catalog.json").is_file();
    let mut papers = if existing {
        read_catalog(root)?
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
    if !seed.join("catalog.json").is_file() {
        return if existing {
            Ok(papers)
        } else {
            Err("当前安装没有找到套卷资料。请从项目目录启动题库。".into())
        };
    }
    if let Ok(baseline) = fs::read_to_string(root.join(CLOUD_SEED_BASE)) {
        let current = fs::read(seed.join("catalog.json")).map_err(error)?;
        if crate::cloud::hash(&current) == baseline {
            return Ok(papers);
        }
    }
    let mut by_id: HashMap<_, _> = papers
        .iter_mut()
        .map(|paper| (paper.id.clone(), paper))
        .collect();
    let mut incoming = Vec::new();
    for mut source in read_catalog(seed)? {
        if let Some(paper) = by_id.get_mut(&source.id) {
            if paper.kind != "deleted" && paper.review.is_none() && source.review.is_some() {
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
        let input = local_image(seed, path).ok_or_else(|| format!("套卷配图缺失：{path}"))?;
        atomic_write(&root.join(path), &fs::read(input).map_err(error)?)?;
    }
    papers.extend(incoming);
    atomic_write(
        &root.join("catalog.json"),
        &serde_json::to_vec(&papers).map_err(error)?,
    )?;
    Ok(papers)
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrashAction {
    Trash,
    Restore,
    Delete,
}

#[tauri::command]
pub fn change_paper_trash(
    store: State<'_, Store>,
    paper_id: String,
    action: TrashAction,
) -> Result<()> {
    let _lock = store.lock_file(".papers.lock")?;
    change_trash_at(&store.root.join("papers"), &paper_id, action)
}

fn change_trash_at(root: &Path, paper_id: &str, action: TrashAction) -> Result<()> {
    let mut papers = read_catalog(root)?;
    let index = papers
        .iter()
        .position(|paper| paper.id == paper_id && paper.kind != "deleted")
        .ok_or("找不到这份试卷")?;
    let paper = &mut papers[index];
    match action {
        TrashAction::Trash => paper.trashed = true,
        TrashAction::Restore => paper.trashed = false,
        TrashAction::Delete => {
            if !paper.trashed {
                return Err("请先将试卷移入垃圾箱".into());
            }
            let removed = papers.remove(index);
            let still_used: HashSet<_> = papers
                .iter()
                .flat_map(|paper| &paper.rows)
                .flat_map(|row| row.question.images())
                .collect();
            let orphaned: Vec<_> = removed
                .rows
                .iter()
                .flat_map(|row| row.question.images())
                .collect::<HashSet<_>>()
                .into_iter()
                .filter(|path| valid_image_path(path) && !still_used.contains(path))
                .filter_map(|path| local_image(root, path))
                .collect();
            papers.insert(index, removed.into_tombstone());
            atomic_write(
                &root.join("catalog.json"),
                &serde_json::to_vec(&papers).map_err(error)?,
            )?;
            for path in orphaned {
                if let Err(err) = fs::remove_file(path) {
                    eprintln!("清理已删除试卷的配图失败：{err}");
                }
            }
            return Ok(());
        }
    }
    atomic_write(
        &root.join("catalog.json"),
        &serde_json::to_vec(&papers).map_err(error)?,
    )
}

#[tauri::command]
pub fn save_paper_review(
    store: State<'_, Store>,
    paper_id: String,
    review: PaperReview,
    training_title: Option<String>,
) -> Result<Paper> {
    let _lock = store.lock_file(".papers.lock")?;
    save_review_at(&store.root.join("papers"), paper_id, review, training_title)
}

#[tauri::command]
pub fn bind_free_training(
    store: State<'_, Store>,
    training_id: String,
    paper_id: String,
) -> Result<Paper> {
    let _lock = store.lock_file(".papers.lock")?;
    bind_training_at(&store.root.join("papers"), &training_id, &paper_id)
}

fn bind_training_at(root: &Path, training_id: &str, paper_id: &str) -> Result<Paper> {
    let mut papers = read_catalog(root)?;
    let source = papers
        .iter()
        .position(|paper| paper.id == training_id && paper.kind == "training" && paper.active())
        .ok_or("找不到这条自由训练记录，可能已绑定")?;
    let mut training = papers.remove(source);
    training
        .review_history
        .push(training.review.take().ok_or("这条自由训练没有做题记录")?);
    let index = papers
        .iter()
        .position(|paper| {
            paper.id == paper_id
                && paper.active()
                && matches!(paper.kind.as_str(), "official" | "mock")
        })
        .ok_or("找不到要绑定的试卷")?;
    let target = &mut papers[index];
    let numbers: HashSet<_> = target.rows.iter().map(|row| row.number).collect();
    let mut missing: Vec<_> = training
        .review_history
        .iter()
        .flat_map(|review| &review.questions)
        .filter_map(|(&number, record)| {
            (!numbers.contains(&number) && record.has_record()).then_some(number)
        })
        .collect();
    missing.sort_unstable();
    missing.dedup();
    if !missing.is_empty() {
        let labels = missing
            .iter()
            .map(u16::to_string)
            .collect::<Vec<_>>()
            .join("、");
        return Err(format!(
            "目标试卷缺少有训练数据的题号：{labels}。请选择题号匹配的试卷。"
        ));
    }
    if training.review_history.iter().any(|review| {
        review.training_id.as_ref().is_some_and(|id| {
            target
                .review_history
                .iter()
                .chain(&target.review)
                .any(|existing| existing.training_id.as_ref() == Some(id))
        })
    }) {
        return Err("目标试卷已包含这条训练，请检查历次记录".into());
    }
    for review in &mut training.review_history {
        review
            .questions
            .retain(|number, _| numbers.contains(number));
    }
    // Keep the most recent attempt current and retain every earlier record.
    target.review_history.extend(target.review.take());
    target.review_history.extend(training.review_history);
    target
        .review_history
        .sort_by(|a, b| a.completed_on.cmp(&b.completed_on));
    target.review = target.review_history.pop();
    atomic_write(
        &root.join("catalog.json"),
        &serde_json::to_vec(&papers).map_err(error)?,
    )?;
    Ok(papers.swap_remove(index))
}

fn save_review_at(
    root: &Path,
    paper_id: String,
    mut review: PaperReview,
    training_title: Option<String>,
) -> Result<Paper> {
    let mut papers = if root.join("catalog.json").is_file() {
        read_catalog(root)?
    } else {
        Vec::new()
    };
    let index = match papers.iter().position(|paper| paper.id == paper_id) {
        Some(index) if papers[index].active() => index,
        Some(_) => return Err("请先从垃圾箱还原试卷".into()),
        None if review.training_id.as_ref().is_some_and(|id| {
            id.len() == 32
                && id.bytes().all(|b| b.is_ascii_hexdigit())
                && paper_id == format!("training-{id}")
        }) =>
        {
            let title = training_title
                .as_deref()
                .map(str::trim)
                .filter(|title| !title.is_empty())
                .ok_or("请填写自由训练的试卷名称")?;
            papers.push(Paper {
                id: paper_id,
                title: title.into(),
                year: review
                    .completed_on
                    .get(..4)
                    .and_then(|year| year.parse().ok())
                    .unwrap_or(0),
                region: String::new(),
                kind: "training".into(),
                source_file: String::new(),
                created_at: None,
                updated_at: None,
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
                trashed: false,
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
    if let Some(timing) = &review.timing {
        let totals = timing_totals(timing, &paper.rows)?;
        for (number, item) in &mut review.questions {
            if item.elapsed_ms.is_some() {
                item.elapsed_ms = Some(0);
            }
            if let Some(total) = totals.get(number) {
                item.elapsed_ms = Some(*total);
            }
        }
        if totals
            .keys()
            .any(|number| !review.questions.contains_key(number))
        {
            return Err("时间轴题号缺少对应的做题记录".into());
        }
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
        .filter(|paper| paper.active())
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
        if crate::cloud_library::image_name(path).is_some() {
            if local_image(&root, path).is_none() {
                return Err("找不到已同步的套卷配图".into());
            }
            continue;
        }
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
    current.analysis_incomplete = question.analysis_incomplete;
    current.note = question.note;
    current.image_widths = question.image_widths;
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
    read_paper_image_at(&store.root.join("papers"), &path)
}

fn read_paper_image_at(root: &Path, path: &str) -> Result<String> {
    if !valid_image_path(path) && crate::cloud_library::image_name(path).is_none() {
        return Err("套卷配图路径无效".into());
    }
    image_data(&local_image(root, path).ok_or("找不到套卷配图")?)
}

fn timing_totals(timing: &[QuestionTiming], rows: &[PaperRow]) -> Result<HashMap<u16, u64>> {
    let mut totals = HashMap::new();
    let mut start = 0;
    for entry in timing {
        if entry.end_ms <= start
            || entry.end_ms > 2 * 60 * 60 * 1000
            || !rows.iter().any(|row| row.number == entry.number)
        {
            return Err("请检查做题时间轴的题号和时间节点".into());
        }
        *totals.entry(entry.number).or_insert(0) += entry.end_ms - start;
        start = entry.end_ms;
    }
    Ok(totals)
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
    fn paper_image_reader_loads_a_synced_image_and_rejects_unsafe_paths() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let bytes = b"test image";
        let path = format!("images/cloud/{}.png", crate::cloud::hash(bytes));
        fs::create_dir_all(root.join("images/cloud")).unwrap();
        fs::write(root.join(&path), bytes).unwrap();
        assert_eq!(read_paper_image_at(root, &path).unwrap(),
            format!("data:image/png;base64,{}", STANDARD.encode(bytes)));
        assert!(read_paper_image_at(root, &format!("images/cloud/../{path}")).is_err());
    }

    #[test]
    fn training_draft_round_trip_and_completed_review_cleanup() {
        let workspace = tempfile::tempdir().unwrap();
        let root = workspace.path();
        let id = "0123456789abcdef0123456789abcdef";
        let draft = TrainingDraft {
            id: id.into(),
            paper_id: String::new(),
            title: "临时试卷".into(),
            elapsed_ms: 42_000,
            timeline: vec![QuestionTiming { number: 1, end_ms: 38_000 }],
            finished: false,
        };
        save_training_draft_at(root, id, Some(draft)).unwrap();
        save_training_draft_at(root, "other", None).unwrap();
        let restored = load_training_draft_at(root).unwrap().unwrap();
        assert_eq!(restored.id, id);
        assert_eq!(restored.elapsed_ms, 42_000);
        assert_eq!(restored.timeline[0].end_ms, 38_000);

        let review = serde_json::from_value(serde_json::json!({
            "done": true, "completed_on": "2026-12-06", "max_score": 150,
            "ideal_score": 150, "questions": {}, "training_id": id,
        })).unwrap();
        save_review_at(&root.join("papers"), format!("training-{id}"), review, Some("临时试卷".into())).unwrap();
        assert!(load_training_draft_at(root).unwrap().is_none());
        assert!(!root.join(TRAINING_DRAFT_FILE).exists());
    }

    #[test]
    fn trash_restore_and_permanent_deletion_survive_reloading_the_seed() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("catalog");
        let seed = directory.path().join("seed");
        fs::create_dir_all(&seed).unwrap();
        fs::write(seed.join("catalog.json"), br#"[{
          "id":"paper-1","kind":"mock","title":"Paper","year":2026,"region":"","source_file":"test.tex","rows":[],
          "review":{"done":true,"completed_on":"2026-11-01","max_score":150,"ideal_score":145,"questions":{}}
        }]"#).unwrap();
        load_papers_at(&root, &seed).unwrap();
        assert!(change_trash_at(&root, "paper-1", TrashAction::Delete).is_err());
        change_trash_at(&root, "paper-1", TrashAction::Trash).unwrap();
        let mut items = load_papers_at(&root, &seed).unwrap();
        assert!(items[0].trashed && !items[0].active());
        assert_eq!(
            items.pop().unwrap().review.unwrap().ideal_score,
            Some(145.0)
        );
        change_trash_at(&root, "paper-1", TrashAction::Restore).unwrap();
        assert!(read_catalog(&root).unwrap()[0].active());
        change_trash_at(&root, "paper-1", TrashAction::Trash).unwrap();
        change_trash_at(&root, "paper-1", TrashAction::Delete).unwrap();
        let items = load_papers_at(&root, &seed).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].kind, "deleted");
        assert!(
            items[0].review.is_none()
                && items[0].title.is_empty()
                && items[0].source_file.is_empty()
        );
        assert!(change_trash_at(&root, "paper-1", TrashAction::Restore).is_err());
    }

    #[test]
    fn binding_moves_training_into_paper_history_and_preserves_latest_review() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let catalog = root.join("catalog.json");
        fs::write(&catalog, br#"[
          {"id":"training-1","kind":"training","title":"Training","year":2026,"region":"","source_file":"","rows":[],
            "review":{"done":true,"completed_on":"2026-10-10","max_score":150,"ideal_score":149,"training_id":"first",
              "questions":{"1":{"deduction":2,"nontechnical_loss":1,"note":"check calculation","elapsed_ms":57000},
                "19":{"deduction":null,"note":""}}}},
          {"id":"paper-1","kind":"mock","title":"Paper","year":2026,"region":"","source_file":"","rows":[],
            "review":{"done":true,"completed_on":"2026-11-01","max_score":150,"ideal_score":150,"training_id":"second","questions":{}}}
        ]"#).unwrap();
        let unchanged = fs::read(&catalog).unwrap();
        assert!(bind_training_at(root, "training-1", "paper-1").is_err());
        assert_eq!(fs::read(&catalog).unwrap(), unchanged);

        let mut papers = read_catalog(root).unwrap();
        papers[1].rows.push(PaperRow {
            number: 1,
            section: String::new(),
            question: Question::default(),
        });
        fs::write(&catalog, serde_json::to_vec(&papers).unwrap()).unwrap();
        let saved = bind_training_at(root, "training-1", "paper-1").unwrap();
        assert_eq!(saved.review.unwrap().training_id.as_deref(), Some("second"));
        let history = &saved.review_history[0];
        assert_eq!(history.training_id.as_deref(), Some("first"));
        assert_eq!(history.ideal_score, Some(149.0));
        assert_eq!(history.questions[&1].elapsed_ms, Some(57_000));
        assert_eq!(history.questions[&1].note, "check calculation");
        assert_eq!(history.questions[&1].nontechnical_loss, Some(1.0));
        assert!(!history.questions.contains_key(&19));
        assert_eq!(read_catalog(root).unwrap().len(), 1);
        assert!(bind_training_at(root, "training-1", "paper-1").is_err());
    }

    #[test]
    fn persists_the_free_training_title_and_keeps_it_on_resave() {
        let directory = tempfile::tempdir().unwrap();
        let id = "1".repeat(32);
        let paper_id = format!("training-{id}");
        let review = || PaperReview {
            done: true,
            completed_on: "2026-11-30".into(),
            max_score: 150.0,
            ideal_score: None,
            questions: BTreeMap::new(),
            training_id: Some(id.clone()),
            timing: None,
        };
        let root = directory.path();
        for title in [None, Some("　 ".into())] {
            assert_eq!(
                save_review_at(root, paper_id.clone(), review(), title)
                    .err()
                    .as_deref(),
                Some("请填写自由训练的试卷名称")
            );
        }
        assert!(!root.join("catalog.json").exists());

        let title = "某校高三数学期中卷";
        let saved =
            save_review_at(root, paper_id.clone(), review(), Some(format!(" {title} "))).unwrap();
        assert_eq!(saved.title, title);
        assert_eq!(read_catalog(root).unwrap()[0].title, title);
        assert_eq!(
            save_review_at(root, paper_id, review(), None)
                .unwrap()
                .title,
            title
        );
    }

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


pub fn pack_cloud_catalog(store: &Store) -> Result<Vec<u8>> {
    let root = store.root.join("papers");
    let seed = store.source.join("papers");
    let papers = if root.join("catalog.json").is_file() || seed.join("catalog.json").is_file() {
        load_papers_at(&root, &seed)?
    } else {
        Vec::new()
    };
    crate::cloud_library::pack(&root, papers, |papers| {
        papers.iter_mut().flat_map(|paper| paper.rows.iter_mut().map(|row| &mut row.question)).collect()
    })
}

pub fn apply_cloud_catalog(store: &Store, bytes: &[u8]) -> Result<Vec<u8>> {
    let root = store.root.join("papers");
    let papers: Vec<Paper> = crate::cloud_library::unpack(&root, bytes, |papers: &Vec<Paper>| {
        papers.iter().flat_map(|paper| paper.rows.iter().map(|row| &row.question)).collect()
    })?;
    atomic_write(&root.join("catalog.json"), &serde_json::to_vec_pretty(&papers).map_err(error)?)?;
    let seed = store.source.join("papers/catalog.json");
    if let Ok(source) = fs::read(seed) {
        atomic_write(&root.join(CLOUD_SEED_BASE), crate::cloud::hash(&source).as_bytes())?;
    }
    pack_cloud_catalog(store)
}


pub fn share_payload(store: &Store, id: &str) -> Result<String> {
    let _lock = store.lock_file(".papers.lock")?;
    let root = store.root.join("papers");
    let papers = load_papers_at(&root, &store.source.join("papers"))?;
    let mut paper = papers.into_iter().find(|paper| paper.id == id && paper.active()).ok_or("找不到可分享的套卷")?;
    paper.review = None;
    paper.review_history.clear();
    let bytes = crate::cloud_library::pack(&root, paper, |paper| paper.rows.iter_mut().map(|row| &mut row.question).collect())?;
    String::from_utf8(bytes).map_err(error)
}

pub fn receive_share(store: &Store, id: &str, bytes: &[u8]) -> Result<()> {
    let _lock = store.lock_file(".papers.lock")?;
    let root = store.root.join("papers");
    let seed = store.source.join("papers");
    let mut catalog = if root.join("catalog.json").is_file() || seed.join("catalog.json").is_file() {
        load_papers_at(&root, &seed)?
    } else { Vec::new() };
    let key = format!("shared-{id}");
    if catalog.iter().any(|paper| paper.id == key) { return Ok(()); }
    let mut paper: Paper = crate::cloud_library::unpack(&root, bytes, |paper: &Paper| paper.rows.iter().map(|row| &row.question).collect())?;
    if !paper.active() || !matches!(paper.kind.as_str(), "official" | "mock" | "training") { return Err("分享的套卷资料无效".into()); }
    let date = chrono::Local::now().to_rfc3339();
    paper.id = key;
    paper.created_at = Some(date.clone());
    paper.updated_at = Some(date.clone());
    paper.review = None;
    paper.review_history.clear();
    for row in &mut paper.rows { crate::library_share::imported_question(&mut row.question, crate::library::id(), &date); }
    catalog.push(paper);
    atomic_write(&root.join("catalog.json"), &serde_json::to_vec_pretty(&catalog).map_err(error)?)
}
