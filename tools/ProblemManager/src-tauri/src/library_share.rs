use crate::{
    cloud_library::{pack, unpack},
    library::{self, error, Library, Question, Snapshot, Store},
    papers,
};
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Deserialize, Serialize)]
struct Questions {
    basket: Option<String>,
    rows: Vec<Question>,
}

pub fn imported_question(question: &mut Question, id: String, date: &str) {
    question.id = id;
    question.created_at = date.into();
    question.extra.insert("updated_at".into(), date.into());
    question.book_id = None;
    question.chapter_id = None;
}

#[tauri::command]
pub fn cloud_library_share_payload(
    store: State<'_, Store>,
    kind: String,
    id: String,
    book_id: Option<String>,
) -> Result<String, String> {
    if kind == "paper" {
        return papers::share_payload(&store, &id);
    }
    let snapshot = store.snapshot()?;
    let library = snapshot.library;
    let data = if kind == "question" {
        Questions {
            basket: None,
            rows: vec![library
                .questions
                .into_iter()
                .find(|question| question.id == id)
                .ok_or("找不到这道题")?],
        }
    } else if kind == "basket" {
        let baskets = match book_id {
            Some(id) => {
                &library
                    .books
                    .iter()
                    .find(|book| book.id == id)
                    .ok_or("找不到此书籍题库")?
                    .baskets
            }
            None => &library.baskets,
        };
        let basket = baskets
            .iter()
            .find(|basket| basket.id == id)
            .ok_or("找不到试题篮")?;
        let rows: Vec<_> = basket
            .question_ids
            .iter()
            .filter_map(|id| {
                library
                    .questions
                    .iter()
                    .find(|question| &question.id == id)
                    .cloned()
            })
            .collect();
        Questions {
            basket: Some(basket.name.clone()),
            rows,
        }
    } else {
        return Err("无效的分享类型".into());
    };
    let bytes = pack(&store.root, data, |data| data.rows.iter_mut().collect())?;
    String::from_utf8(bytes).map_err(error)
}

#[tauri::command]
pub fn cloud_library_receive(
    store: State<'_, Store>,
    content: String,
    id: String,
    paper: bool,
) -> Result<Option<Snapshot>, String> {
    if id.len() != 32 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("无效的分享编号".into());
    }
    if paper {
        papers::receive_share(&store, &id, content.as_bytes())?;
        return Ok(None);
    }
    let current = store.snapshot()?;
    let data: Questions = unpack(&store.root, content.as_bytes(), |data: &Questions| {
        data.rows.iter().collect()
    })?;
    let mut library: Library = current.library;
    let date = chrono::Local::now().to_rfc3339();
    let mut ids = Vec::new();
    for (index, mut question) in data.rows.into_iter().enumerate() {
        let key = crate::cloud::hash(format!("{id}/{index}").as_bytes())[..32].to_owned();
        ids.push(key.clone());
        if !library.questions.iter().any(|existing| existing.id == key) {
            imported_question(&mut question, key, &date);
            library.questions.push(question);
        }
    }
    if let Some(name) = data.basket {
        let key = format!("shared-{id}");
        if !library.baskets.iter().any(|existing| existing.id == key) {
            let mut proposed = name.clone();
            let mut copy = 2;
            while library
                .baskets
                .iter()
                .any(|existing| existing.name == proposed)
            {
                proposed = format!("{name}（{copy}）");
                copy += 1;
            }
            library.baskets.push(library::Basket {
                id: key,
                name: proposed,
                question_ids: ids,
                ..Default::default()
            });
        }
    }
    store
        .commit(&current.revision, library, Default::default())
        .map(Some)
}
