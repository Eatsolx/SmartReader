//! A narrow client for the local OpenCode V2 service. The webview never gets
//! the service credential, an arbitrary URL, or access to coding sessions.
use futures_util::StreamExt;
use reqwest::{Client, Method, Url};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{path::PathBuf, time::Duration};
use tauri::{ipc::Channel, Manager};

type Result<T> = std::result::Result<T, String>;
const OFFLINE: &str = "无法连接本机 OpenCode。请启动 OpenCode 后重新连接。";
const DENIED: &str = "不是此阅读器的会话，或会话权限已改变。";

#[derive(Deserialize)]
struct Service {
    url: String,
    password: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    id: String,
    #[serde(rename = "providerID")]
    provider: String,
}
impl Model {
    fn reference(&self) -> Value {
        json!({"id":self.id,"providerID":self.provider})
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    Models,
    Create {
        title: String,
        model: Model,
    },
    Edit {
        title: String,
        archived: bool,
    },
    Fork {
        before: Option<String>,
        title: String,
    },
    Prompt {
        id: String,
        text: String,
        images: Vec<String>,
        model: Model,
    },
    Messages {
        cursor: Option<String>,
    },
    Interrupt,
    Compact {
        id: String,
    },
    Delete,
    Watch,
}

struct Connection {
    client: Client,
    service: Service,
    directory: PathBuf,
}

fn permissions() -> Value {
    json!([{"action":"*","resource":"*","effect":"deny"}])
}

fn valid_id(id: &str, prefix: &str) -> bool {
    id.starts_with(prefix)
        && id.len() < 128
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
}

impl Connection {
    fn connect(service: Service, directory: PathBuf) -> Result<Self> {
        let url = Url::parse(&service.url).map_err(|_| OFFLINE)?;
        if url.scheme() != "http"
            || !matches!(url.host_str(), Some("127.0.0.1" | "[::1]"))
            || url.port().is_none()
            || url.path() != "/"
            || url.query().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
            || service.password.is_empty()
        {
            return Err(OFFLINE.into());
        }
        std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .connect_timeout(Duration::from_secs(3))
            .build()
            .map_err(|_| OFFLINE)?;
        Ok(Self {
            client,
            service,
            directory,
        })
    }

    fn request(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        self.client
            .request(
                method,
                format!("{}/api/{path}", self.service.url.trim_end_matches('/')),
            )
            .basic_auth("opencode", Some(&self.service.password))
    }

    async fn api(&self, method: Method, path: &str, body: Value) -> Result<Value> {
        let mut request = self.request(method, path).timeout(Duration::from_secs(20));
        if !body.is_null() {
            request = request.json(&body);
        }
        let response = request.send().await.map_err(|_| OFFLINE)?;
        if !response.status().is_success() {
            return Err(format!("OpenCode 请求失败（{}）。", response.status()));
        }
        let bytes = response.bytes().await.map_err(|_| OFFLINE)?;
        if bytes.is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_slice(&bytes).map_err(|_| "无法解析 OpenCode 响应。".into())
    }

    fn check(&self, info: &Value) -> Result<()> {
        if info["metadata"]["app"] != "SmartReader"
            || info["location"]["directory"] != json!(self.directory)
            || info["permissions"] != permissions()
        {
            return Err(DENIED.into());
        }
        Ok(())
    }

    async fn models(&self) -> Result<Value> {
        let info = self.api(Method::GET, "info", Value::Null).await?;
        if !info["version"].as_str().unwrap_or("").starts_with("2.") {
            return Err("需要 OpenCode V2。".into());
        }
        let query = url_param("location[directory]", &self.directory.to_string_lossy());
        // The daemon may still be loading providers on its first request.
        let path = format!("model?{query}");
        let mut result = self.api(Method::GET, &path, Value::Null).await?;
        for delay in [250, 750, 1500] {
            if result["data"]
                .as_array()
                .is_some_and(|items| items.iter().any(|m| m["enabled"] == true))
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(delay)).await;
            result = self.api(Method::GET, &path, Value::Null).await?;
        }
        let items=result["data"].as_array().ok_or(OFFLINE)?.iter()
            .filter(|m|m["type"]=="chat" && m["enabled"]==true)
            .map(|m| json!({"id":m["id"],"provider":m["providerID"],"name":m["name"],
                "vision":m["capabilities"]["input"].as_array().is_some_and(|a|a.iter().any(|v|v=="image"))}))
            .collect::<Vec<_>>();
        Ok(json!({"version":info["version"],"models":items}))
    }

    async fn run(&self, id: &str, action: Action, events: Option<Channel<()>>) -> Result<Value> {
        if matches!(action, Action::Models) {
            return self.models().await;
        }
        if !valid_id(id, "ses") {
            return Err(DENIED.into());
        }
        let path = format!("session/{id}");
        if let Action::Create { title, model } = action {
            if !id.starts_with("ses_sr") {
                return Err(DENIED.into());
            }
            let body = json!({"id":id,"title":title,"model":model.reference(),"location":{"directory":self.directory},
                "metadata":{"app":"SmartReader"},"permissions":permissions()});
            let response = self.api(Method::POST, "session", body).await?;
            self.check(&response["data"])?;
            return Ok(json!(id));
        }
        let session = self.api(Method::GET, &path, Value::Null).await?;
        self.check(&session["data"])?;
        let post = |name: &str| format!("{path}/{name}");
        match action {
            Action::Edit { title, archived } => {
                self.api(
                    Method::PATCH,
                    &path,
                    json!({"title":title,"archived":archived}),
                )
                .await
            }
            Action::Delete => self.api(Method::DELETE, &path, Value::Null).await,
            Action::Fork { before, title } => {
                let fork = self
                    .api(Method::POST, &post("fork"), json!({"before":before}))
                    .await?;
                let child = fork["data"]["id"]
                    .as_str()
                    .filter(|s| valid_id(s, "ses"))
                    .ok_or(DENIED)?;
                if fork["data"]["location"]["directory"] != json!(self.directory) {
                    return Err(DENIED.into());
                }
                self.api(Method::PATCH,&format!("session/{child}"),json!({"title":title,"permissions":permissions(),"metadata":{"app":"SmartReader"}})).await?;
                Ok(json!(child))
            }
            Action::Prompt {
                id,
                text,
                images,
                model,
            } => {
                if !valid_id(&id, "msg_")
                    || text.len() > 2_000_000
                    || images.len() > 8
                    || images.iter().any(|s| {
                        s.len() > 14_000_000
                            || !["png", "jpeg", "gif", "webp"]
                                .iter()
                                .any(|t| s.starts_with(&format!("data:image/{t};base64,")))
                    })
                {
                    return Err("消息或图片无效。".into());
                }
                if session["data"]["model"] != model.reference() {
                    self.api(
                        Method::POST,
                        &post("model"),
                        json!({"model":model.reference()}),
                    )
                    .await?;
                }
                let files: Vec<_> = images.iter().map(|uri| json!({"uri":uri})).collect();
                self.api(
                    Method::POST,
                    &post("prompt"),
                    json!({"id":id,"text":text,"files":files}),
                )
                .await?;
                Ok(Value::Null)
            }
            Action::Messages { cursor } => {
                let params = cursor
                    .map(|c| url_param("cursor", &c))
                    .unwrap_or_else(|| "order=desc".into());
                let response = self
                    .api(
                        Method::GET,
                        &post(&format!("message?limit=50&{params}")),
                        Value::Null,
                    )
                    .await?;
                let messages = response["data"]
                    .as_array()
                    .ok_or(OFFLINE)?
                    .iter()
                    .map(public_message)
                    .collect::<Vec<_>>();
                Ok(
                    json!({"messages":messages,"next":response["cursor"]["next"],"time":session["data"]["time"],"outcome":session["data"]["outcome"]}),
                )
            }
            Action::Interrupt => {
                self.api(Method::POST, &post("interrupt"), Value::Null)
                    .await
            }
            Action::Compact { id } => {
                self.api(Method::POST, &post("compact"), json!({"id":id}))
                    .await?;
                Ok(Value::Null)
            }
            Action::Watch => self.watch(id, events.ok_or(OFFLINE)?).await,
            _ => Err(DENIED.into()),
        }
    }

    // Events only invalidate our local snapshot. Never forward the global
    // event bus (or duplicate deltas after a reconnect) into the webview.
    async fn watch(&self, id: &str, channel: Channel<()>) -> Result<Value> {
        let mut stream = self
            .request(Method::GET, "event")
            .timeout(Duration::from_secs(25))
            .send()
            .await
            .map_err(|_| OFFLINE)?
            .error_for_status()
            .map_err(|_| OFFLINE)?
            .bytes_stream();
        let mut line = Vec::new();
        let needle = format!("\"{id}\"");
        while let Some(Ok(bytes)) = stream.next().await {
            line.extend_from_slice(&bytes);
            while let Some(end) = line.iter().position(|b| *b == b'\n') {
                if line.starts_with(b"data:")
                    && String::from_utf8_lossy(&line[..end]).contains(&needle)
                    && channel.send(()).is_err()
                {
                    return Ok(Value::Null);
                }
                line.drain(..=end);
            }
            if line.len() > 4 * 1024 * 1024 {
                break;
            }
        }
        Ok(Value::Null)
    }
}
fn url_param(key: &str, value: &str) -> String {
    let mut url = Url::parse("http://localhost/").unwrap();
    url.query_pairs_mut().append_pair(key, value);
    url.query().unwrap_or("").to_owned()
}
fn public_message(m: &Value) -> Value {
    let text = m["content"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|p| p["type"] == "text")
        .filter_map(|p| p["text"].as_str())
        .collect::<String>();
    json!({"id":m["id"],"type":m["type"],"text":text,"summary":m["summary"],"status":m["status"],
        "outcome":m["outcome"],"error":m["error"]["message"],"finish":m["finish"]})
}

#[tauri::command]
pub async fn opencode(
    app: tauri::AppHandle,
    id: String,
    action: Action,
    events: Channel<()>,
) -> Result<Value> {
    let state = std::env::var_os("XDG_STATE_HOME")
        .map(PathBuf::from)
        .unwrap_or(
            app.path()
                .home_dir()
                .map_err(|_| OFFLINE)?
                .join(".local/state"),
        );
    let service = serde_json::from_slice(
        &std::fs::read(state.join("opencode/service.json")).map_err(|_| OFFLINE)?,
    )
    .map_err(|_| OFFLINE)?;
    Connection::connect(
        service,
        app.path()
            .app_data_dir()
            .map_err(|_| OFFLINE)?
            .join("reading-sessions"),
    )?
    .run(&id, action, Some(events))
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_only() {
        let service = Service {
            url: "https://example.org".into(),
            password: "ignored".into(),
        };
        assert!(Connection::connect(service, PathBuf::new()).is_err());
        assert!(!valid_id("ses_../other", "ses"));
        assert_eq!(
            public_message(
                &json!({"content":[{"type":"reasoning","text":"private"},{"type":"text","text":"reply"}]})
            )["text"],
            "reply"
        );
    }

    #[tokio::test]
    #[ignore = "Requires the local OpenCode V2 daemon"]
    async fn local_service() {
        let home = PathBuf::from(std::env::var_os("HOME").unwrap());
        let service = serde_json::from_slice(
            &std::fs::read(home.join(".local/state/opencode/service.json")).unwrap(),
        )
        .unwrap();
        let directory =
            home.join("Library/Application Support/app.smartreader.next/reading-sessions");
        let conn = Connection::connect(service, directory).unwrap();
        let models = conn.models().await.unwrap();
        println!(
            "OpenCode {}: {} enabled models",
            models["version"],
            models["models"].as_array().unwrap().len()
        );
        let items = models["models"].as_array().unwrap();
        let live = std::env::var("SMARTREADER_TEST_MODEL").ok();
        let m = items
            .iter()
            .find(|m| {
                live.as_ref().is_none_or(|name| {
                    name == &format!(
                        "{}/{}",
                        m["provider"].as_str().unwrap(),
                        m["id"].as_str().unwrap()
                    )
                })
            })
            .expect("enabled OpenCode test model");
        let model = Model {
            id: m["id"].as_str().unwrap().into(),
            provider: m["provider"].as_str().unwrap().into(),
        };
        let id = format!(
            "ses_srtest{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        conn.run(
            &id,
            Action::Create {
                title: "Reader smoke".into(),
                model,
            },
            None,
        )
        .await
        .unwrap();
        let messages = conn.run(&id, Action::Messages { cursor: None }, None).await;
        let result = if live.is_some() {
            exercise_model(&conn, &id, m).await
        } else {
            Ok(())
        };
        let edit = conn
            .run(
                &id,
                Action::Edit {
                    title: "Archived".into(),
                    archived: true,
                },
                None,
            )
            .await;
        conn.run(&id, Action::Delete, None).await.unwrap();
        assert_eq!(messages.unwrap()["messages"], json!([]));
        edit.unwrap();
        result.unwrap();
    }

    async fn exercise_model(conn: &Connection, id: &str, m: &Value) -> Result<()> {
        let anchor = format!("msg_{id}");
        let model = Model {
            id: m["id"].as_str().unwrap().into(),
            provider: m["provider"].as_str().unwrap().into(),
        };
        conn.run(
            id,
            Action::Prompt {
                id: anchor.clone(),
                text: "Isolated reading test. No tools. Output only: SR_OK [p.1]".into(),
                images: vec![],
                model,
            },
            None,
        )
        .await?;
        let turn = wait_idle(conn, id, &anchor).await?;
        if !turn.iter().any(|m| {
            m["type"] == "assistant" && m["text"].as_str().is_some_and(|s| s.contains("SR_OK"))
        }) {
            return Err("Expected a synthetic answer".into());
        }
        let child = conn
            .run(
                id,
                Action::Fork {
                    before: None,
                    title: "Reading fork".into(),
                },
                None,
            )
            .await?;
        let child = child.as_str().ok_or(DENIED)?;
        let copy = conn
            .run(child, Action::Messages { cursor: None }, None)
            .await;
        conn.run(child, Action::Delete, None).await?;
        if !copy?["messages"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["type"] == "assistant")
        {
            return Err("Empty fork".into());
        }
        let compact = format!("msg_compact{id}");
        conn.run(
            id,
            Action::Compact {
                id: compact.clone(),
            },
            None,
        )
        .await?;
        let turn = wait_idle(conn, id, &compact).await?;
        if !turn
            .iter()
            .any(|m| m["type"] == "compaction" && m["status"] == "completed")
        {
            return Err("Missing summary".into());
        }
        Ok(())
    }

    async fn wait_idle(conn: &Connection, id: &str, anchor: &str) -> Result<Vec<Value>> {
        for _ in 0..90 {
            tokio::time::sleep(Duration::from_secs(1)).await;
            let page = conn
                .run(id, Action::Messages { cursor: None }, None)
                .await?;
            let messages = page["messages"].as_array().ok_or(OFFLINE)?;
            if let Some(end) = messages.iter().position(|m| m["id"] == anchor) {
                let turn = &messages[..=end];
                if turn.iter().any(|m| {
                    m["type"] == "idle" || m["type"] == "compaction" && m["status"] == "completed"
                }) {
                    println!(
                        "Newest first: {:?}",
                        turn.iter()
                            .map(|m| (&m["type"], &m["outcome"], &m["status"]))
                            .collect::<Vec<_>>()
                    );
                    return Ok(turn.to_vec());
                }
            }
        }
        Err("OpenCode test timed out".into())
    }
}
