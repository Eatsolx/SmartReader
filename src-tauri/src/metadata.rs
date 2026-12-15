use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Query {
    doi: String,
    title: String,
    arxiv: String,
}
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    title: String,
    authors: String,
    year: String,
    doi: String,
    source: String,
    url: String,
    exact: bool,
}

fn validate(q: &Query) -> Result<(), String> {
    if q.title.len() > 2048
        || q.doi.len() > 512
        || q.arxiv.len() > 80
        || q.title.chars().any(char::is_control)
        || q.doi.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("检索条件不正确。".into());
    }
    if !q.doi.is_empty() && (!q.doi.starts_with("10.") || !q.doi.contains('/')) {
        return Err("DOI 格式不正确。".into());
    }
    if !q
        .arxiv
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '/'))
    {
        return Err("arXiv 标识不正确。".into());
    }
    if q.title.trim().is_empty() && q.doi.is_empty() && q.arxiv.is_empty() {
        return Err("没有可用于检索的标题或标识符。".into());
    }
    Ok(())
}
fn plain(s: &str, max: usize) -> String {
    let mut tag = false;
    s.chars()
        .filter(|c| {
            if *c == '<' {
                tag = true;
                return false;
            }
            if *c == '>' {
                tag = false;
                return false;
            }
            !tag && !c.is_control()
        })
        .take(max)
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
fn crossref(v: &Value, exact: bool) -> Option<Candidate> {
    let title = plain(v["title"][0].as_str()?, 2048);
    if title.is_empty() {
        return None;
    }
    let authors = v["author"]
        .as_array()
        .map(|a| {
            a.iter()
                .take(80)
                .map(|p| {
                    let name = format!(
                        "{} {}",
                        p["given"].as_str().unwrap_or(""),
                        p["family"].as_str().unwrap_or("")
                    );
                    plain(
                        if name.trim().is_empty() {
                            p["name"].as_str().unwrap_or("")
                        } else {
                            &name
                        },
                        256,
                    )
                })
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("; ")
        })
        .unwrap_or_default();
    let year = ["published-print", "published-online", "issued", "created"]
        .iter()
        .find_map(|k| v[k]["date-parts"][0][0].as_u64())
        .map(|n| n.to_string())
        .unwrap_or_default();
    let doi = plain(v["DOI"].as_str().unwrap_or(""), 512);
    let mut url = reqwest::Url::parse("https://doi.org/").ok()?;
    url.path_segments_mut().ok()?.push(&doi);
    Some(Candidate {
        title,
        authors,
        year,
        doi,
        source: "Crossref".into(),
        url: url.to_string(),
        exact,
    })
}
fn arxiv(xml: &str) -> Result<Vec<Candidate>, String> {
    use quick_xml::{events::Event, Reader};
    let mut reader = Reader::from_str(xml);
    let mut stack = Vec::<String>::new();
    let mut item = None::<Candidate>;
    let mut authors = Vec::new();
    let mut author = String::new();
    let mut output = Vec::new();
    loop {
        match reader
            .read_event()
            .map_err(|_| "arXiv 返回的数据无法解析。")?
        {
            Event::Start(e) => {
                let name = e.local_name().as_ref().to_string();
                if name == "entry" {
                    item = Some(Candidate {
                        source: "arXiv".into(),
                        exact: true,
                        ..Default::default()
                    });
                    authors.clear();
                }
                if name == "author" {
                    author.clear();
                }
                stack.push(name);
            }
            Event::Text(e) => {
                if let Some(c) = &mut item {
                    let decoded = e.xml10_content();
                    let text = quick_xml::escape::unescape(&decoded)
                        .map_err(|_| "arXiv 文字格式无效。")?;
                    match stack.last().map(String::as_str) {
                        Some("title") => c.title.push_str(&text),
                        Some("id") => c.url.push_str(&text),
                        Some("published") if c.year.is_empty() => {
                            c.year = text.chars().take(4).collect()
                        }
                        Some("doi") => c.doi.push_str(&text),
                        Some("name") if stack.iter().any(|n| n == "author") => {
                            author.push_str(&text)
                        }
                        _ => {}
                    }
                }
            }
            Event::GeneralRef(e) => {
                let text = quick_xml::escape::unescape(&format!("&{};", e.as_ref()))
                    .map_err(|_| "arXiv 字符引用无效。")?
                    .into_owned();
                if let Some(c) = &mut item {
                    match stack.last().map(String::as_str) {
                        Some("title") => c.title.push_str(&text),
                        Some("name") if stack.iter().any(|n| n == "author") => {
                            author.push_str(&text)
                        }
                        Some("doi") => c.doi.push_str(&text),
                        _ => {}
                    }
                }
            }
            Event::End(e) => {
                let name = e.local_name().as_ref().to_string();
                if name == "author" && !author.is_empty() {
                    authors.push(plain(&author, 256));
                }
                if name == "entry" {
                    if let Some(mut c) = item.take() {
                        c.title = plain(&c.title, 2048);
                        c.authors = authors
                            .iter()
                            .take(80)
                            .cloned()
                            .collect::<Vec<_>>()
                            .join("; ");
                        c.url = c.url.replace("http://", "https://");
                        if !c.title.is_empty() && c.url.starts_with("https://arxiv.org/abs/") {
                            output.push(c);
                        }
                    }
                }
                stack.pop();
            }
            Event::DocType(_) => return Err("不接受包含 DTD 的元数据。".into()),
            Event::Eof => break,
            _ => {}
        }
    }
    Ok(output)
}
async fn get(client: &reqwest::Client, url: reqwest::Url) -> Result<Vec<u8>, String> {
    let response = client.get(url).send().await.map_err(|error| {
        #[cfg(test)]
        eprintln!("metadata transport: {error:?}");
        let _ = error;
        "元数据服务暂时无法连接，请稍后重试。"
    })?;
    if !response.status().is_success() {
        return Err(format!(
            "元数据服务返回 HTTP {}。",
            response.status().as_u16()
        ));
    }
    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| "元数据接收中断。")?;
        if bytes.len() + chunk.len() > 2 * 1024 * 1024 {
            return Err("元数据响应过大。".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}
#[tauri::command]
pub async fn metadata_lookup(query: Query) -> Result<Vec<Candidate>, String> {
    validate(&query)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .connect_timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("SmartReader/0.1 (bibliographic metadata lookup)")
        .build()
        .map_err(|_| "检索服务不可用。")?;
    if !query.arxiv.is_empty() && query.doi.is_empty() {
        let mut url =
            reqwest::Url::parse("https://export.arxiv.org/api/query").map_err(|e| e.to_string())?;
        url.query_pairs_mut().append_pair("id_list", &query.arxiv);
        return arxiv(
            std::str::from_utf8(&get(&client, url).await?).map_err(|_| "元数据编码无效。")?,
        );
    }
    let mut url =
        reqwest::Url::parse("https://api.crossref.org/works").map_err(|e| e.to_string())?;
    if !query.doi.is_empty() {
        url.path_segments_mut()
            .map_err(|_| "检索地址无效。")?
            .push(&query.doi);
    } else {
        url.query_pairs_mut()
            .append_pair("query.bibliographic", &query.title)
            .append_pair("rows", "5");
    }
    let bytes = get(&client, url).await?;
    let data: Value = serde_json::from_slice(&bytes).map_err(|_| "元数据响应无法解析。")?;
    if !query.doi.is_empty() {
        Ok(crossref(&data["message"], true).into_iter().collect())
    } else {
        Ok(data["message"]["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| crossref(v, false))
            .take(5)
            .collect())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    #[ignore = "Explicit network integration test; sends only a public synthetic test DOI"]
    async fn live_crossref_lookup() {
        let results = metadata_lookup(Query {
            doi: "10.1038/nphys1170".into(),
            title: String::new(),
            arxiv: String::new(),
        })
        .await
        .unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].doi.to_lowercase(), "10.1038/nphys1170");
        assert!(
            !results[0].title.is_empty()
                && !results[0].authors.is_empty()
                && !results[0].year.is_empty()
        );
        assert!(results[0].exact);
        println!(
            "Crossref HTTPS: {} | {} | {}",
            results[0].title, results[0].authors, results[0].year
        );
    }
    #[test]
    fn validates_only_identifiers_not_urls() {
        assert!(validate(&Query {
            doi: "https://evil.test".into(),
            title: "".into(),
            arxiv: "".into()
        })
        .is_err());
        assert!(validate(&Query {
            doi: "10.1000/test".into(),
            title: "Title".into(),
            arxiv: "".into()
        })
        .is_ok());
        assert!(validate(&Query {
            doi: "".into(),
            title: "Title".into(),
            arxiv: "../../?url=evil".into()
        })
        .is_err());
    }
    #[test]
    fn parses_crossref_and_atom_as_plain_metadata() {
        let c = crossref(&serde_json::json!({"title":["A <i>paper</i>"],"author":[{"given":"A","family":"Reader"}],"DOI":"10.1/x","issued":{"date-parts":[[2024]]}}),true).unwrap();
        assert_eq!(c.title, "A paper");
        assert_eq!(c.authors, "A Reader");
        assert_eq!(c.year, "2024");
        let a = arxiv("<feed><entry><id>http://arxiv.org/abs/2401.00001</id><title>A &amp; B</title><author><name>A Reader</name></author><published>2024-01-01</published></entry></feed>").unwrap();
        assert_eq!(a[0].title, "A & B");
        assert_eq!(a[0].year, "2024");
        assert_eq!(a[0].authors, "A Reader");
        assert!(arxiv("<!DOCTYPE x><feed/>").is_err());
    }
}
