//! Local persistence and credential-isolated HTTP. No model tools or arbitrary file access.
use futures_util::StreamExt;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{ipc::Channel, Manager};
use tokio::sync::Notify;

type Result<T> = std::result::Result<T, String>;
const SERVICE: &str = "SmartReader.AI";
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub protocol: String,
    pub base_url: String,
    pub model: String,
    pub vision: bool,
    pub context_chars: u32,
    #[serde(default)]
    pub auth: String,
    #[serde(default)]
    pub has_key: bool,
}
pub struct Ai {
    db: Mutex<Connection>,
    client: reqwest::Client,
    running: Mutex<HashMap<String, Arc<Notify>>>,
}
impl Ai {
    pub fn new(path: &Path) -> Result<Self> {
        let db = Connection::open(path).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))
                .map_err(|e| e.to_string())?;
        }
        db.busy_timeout(Duration::from_secs(5))
            .map_err(|e| e.to_string())?;
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS objects(kind TEXT NOT NULL,id TEXT NOT NULL,value TEXT NOT NULL,updated INTEGER NOT NULL DEFAULT (unixepoch()),PRIMARY KEY(kind,id));").map_err(|e| e.to_string())?;
        Ok(Self {
            db: Mutex::new(db),
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(15))
                .timeout(Duration::from_secs(240))
                .build()
                .map_err(|e| e.to_string())?,
            running: Mutex::default(),
        })
    }
    fn list(&self, kind: &str) -> Result<Vec<Value>> {
        let db = self.db.lock().map_err(|_| "本地数据库忙，请重试。")?;
        let mut query = db
            .prepare("SELECT value FROM objects WHERE kind=?1 ORDER BY updated DESC,rowid DESC")
            .map_err(|e| e.to_string())?;
        let rows = query
            .query_map([kind], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.map(|row| {
            serde_json::from_str(&row.map_err(|e| e.to_string())?).map_err(|e| e.to_string())
        })
        .collect()
    }
    fn put(&self, kind: &str, id: &str, value: &Value) -> Result<()> {
        if !valid_id(id) {
            return Err("无效的记录编号。".into());
        }
        let value = value.to_string();
        if value.len() > 32 * 1024 * 1024 {
            return Err("此记录超过 32 MB；请减少附件。".into());
        }
        self.db.lock().map_err(|_| "本地数据库忙，请重试。")?.execute("INSERT INTO objects(kind,id,value) VALUES(?1,?2,?3) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value,updated=unixepoch()", params![kind,id,value]).map_err(|e| e.to_string())?;
        Ok(())
    }
    fn provider(&self, id: &str) -> Result<Provider> {
        self.list("providers")?
            .into_iter()
            .find(|v| v["id"] == id)
            .ok_or_else(|| "请先在设置中添加服务商。".into())
            .and_then(|v| serde_json::from_value(v).map_err(|e| e.to_string()))
    }
}
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 100
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
}
fn key_entry(id: &str) -> Result<keyring::Entry> {
    keyring::Entry::new(SERVICE, id).map_err(|_| "无法访问系统密钥存储。".into())
}
fn root(provider: &Provider) -> Result<reqwest::Url> {
    let url = reqwest::Url::parse(&provider.base_url).map_err(|_| "API 地址格式不正确。")?;
    let local = matches!(
        url.host_str(),
        Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
    );
    if (url.scheme() != "https" && !(local && url.scheme() == "http"))
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || url.query().is_some()
    {
        return Err(
            "请使用 HTTPS API 根地址；仅本机服务允许 HTTP。不要在地址中填写密钥或查询参数。".into(),
        );
    }
    Ok(url)
}
fn endpoint(provider: &Provider, models: bool) -> Result<reqwest::Url> {
    let mut url = root(provider)?;
    let base = url.path().trim_end_matches('/').to_string();
    let suffix = if models {
        "models".into()
    } else {
        match provider.protocol.as_str() {
            "openai" => "chat/completions".into(),
            "responses" => "responses".into(),
            "anthropic" => "messages".into(),
            "gemini" => {
                if provider.model.is_empty()
                    || !provider
                        .model
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"-._".contains(&c))
                {
                    return Err("Gemini 模型名称无效。".into());
                }
                format!("models/{}:streamGenerateContent", provider.model)
            }
            _ => return Err("不支持的 API 协议。".into()),
        }
    };
    url.set_path(&format!("{base}/{suffix}"));
    if !models && provider.protocol == "gemini" {
        url.set_query(Some("alt=sse"));
    }
    Ok(url)
}
fn request(ai: &Ai, p: &Provider, models: bool) -> Result<reqwest::RequestBuilder> {
    let url = endpoint(p, models)?;
    let mut request = if models {
        ai.client.get(url)
    } else {
        ai.client.post(url)
    };
    let key = match key_entry(&p.id)?.get_password() {
        Ok(value) => value,
        Err(keyring::Error::NoEntry) => String::new(),
        Err(_) => return Err("系统密钥存储拒绝访问，请重新保存 API Key。".into()),
    };
    if !key.is_empty() {
        request = if p.protocol == "anthropic" {
            request.header("x-api-key", key)
        } else if p.protocol == "gemini" {
            request.header("x-goog-api-key", key)
        } else if p.auth == "api-key" {
            request.header("api-key", key)
        } else {
            request.bearer_auth(key)
        };
    } else if !matches!(
        root(p)?.host_str(),
        Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
    ) {
        return Err("请先保存 API Key。".into());
    }
    if p.protocol == "anthropic" {
        request = request.header("anthropic-version", "2023-06-01");
    }
    Ok(request)
}

#[tauri::command]
pub async fn ai_list(app: tauri::AppHandle, kind: String) -> Result<Vec<Value>> {
    tauri::async_runtime::spawn_blocking(move || {
        if !["providers", "conversations", "preferences", "notes"].contains(&kind.as_str()) {
            return Err("未知记录类型。".into());
        }
        app.state::<Ai>().list(&kind)
    })
    .await
    .map_err(|_| "本地读取任务失败。")?
}
#[tauri::command]
pub async fn ai_put(app: tauri::AppHandle, kind: String, id: String, value: Value) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        if !["conversations", "preferences", "notes"].contains(&kind.as_str()) {
            return Err("未知记录类型。".into());
        }
        app.state::<Ai>().put(&kind, &id, &value)
    })
    .await
    .map_err(|_| "本地保存任务失败。")?
}
#[tauri::command]
pub async fn ai_delete(app: tauri::AppHandle, kind: String, id: String) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        if !["providers", "conversations"].contains(&kind.as_str()) {
            return Err("未知记录类型。".into());
        }
        if kind == "providers" {
            match key_entry(&id)?.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => {}
                Err(_) => return Err("无法删除密钥，记录未删除。".into()),
            }
        }
        app.state::<Ai>()
            .db
            .lock()
            .map_err(|_| "数据库忙。")?
            .execute(
                "DELETE FROM objects WHERE kind=?1 AND id=?2",
                params![kind, id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|_| "删除任务失败。")?
}
#[tauri::command]
pub async fn ai_save_provider(
    app: tauri::AppHandle,
    mut provider: Provider,
    key: Option<String>,
) -> Result<Provider> {
    tauri::async_runtime::spawn_blocking(move || {
        root(&provider)?;
        if !valid_id(&provider.id) || provider.name.trim().is_empty() {
            return Err("请填写服务名称。".into());
        }
        if !["openai", "responses", "anthropic", "gemini"].contains(&provider.protocol.as_str()) {
            return Err("不支持的 API 协议。".into());
        }
        let ai = app.state::<Ai>();
        if let Ok(old) = ai.provider(&provider.id) {
            if old.base_url != provider.base_url && old.has_key && key.is_none() {
                return Err("API 地址已改变，请重新输入密钥，以免发往错误地址。".into());
            }
            provider.has_key = old.has_key;
        } else {
            provider.has_key = false;
        }
        if let Some(key) = key {
            if key.is_empty() {
                match key_entry(&provider.id)?.delete_credential() {
                    Ok(()) | Err(keyring::Error::NoEntry) => {}
                    Err(_) => return Err("无法清除旧密钥。".into()),
                };
                provider.has_key = false;
            } else {
                key_entry(&provider.id)?
                    .set_password(&key)
                    .map_err(|_| "无法保存到系统密钥存储；配置未保存。")?;
                provider.has_key = true;
            }
        }
        provider.context_chars = provider.context_chars.clamp(4000, 120000);
        ai.put(
            "providers",
            &provider.id,
            &serde_json::to_value(&provider).map_err(|e| e.to_string())?,
        )?;
        Ok(provider)
    })
    .await
    .map_err(|_| "保存服务商失败。")?
}
#[tauri::command]
pub async fn ai_models(app: tauri::AppHandle, provider_id: String) -> Result<Value> {
    let ai = app.state::<Ai>();
    let p = ai.provider(&provider_id)?;
    let response = request(&ai, &p, true)?
        .send()
        .await
        .map_err(|_| "无法连接 API；请检查地址、代理和网络。")?;
    if !response.status().is_success() {
        return Err(format!(
            "获取模型失败（HTTP {}）。",
            response.status().as_u16()
        ));
    }
    let mut stream = response.bytes_stream();
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| "无法读取模型列表。")?;
        if bytes.len() + chunk.len() > 2 * 1024 * 1024 {
            return Err("模型列表过大。".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "服务商没有返回 JSON 模型列表。".into())
}
#[derive(Clone, Serialize)]
pub struct WireEvent {
    pub data: String,
}
#[tauri::command]
pub fn ai_cancel(state: tauri::State<'_, Ai>, request_id: String) {
    if let Ok(requests) = state.running.lock() {
        if let Some(notify) = requests.get(&request_id) {
            notify.notify_one();
        }
    }
}
#[tauri::command]
pub async fn ai_stream(
    app: tauri::AppHandle,
    provider_id: String,
    request_id: String,
    body: Value,
    on_event: Channel<WireEvent>,
) -> Result<()> {
    if !valid_id(&request_id) || body.to_string().len() > 24 * 1024 * 1024 {
        return Err("请求过大或编号无效。".into());
    }
    let ai = app.state::<Ai>();
    let p = ai.provider(&provider_id)?;
    let notify = Arc::new(Notify::new());
    {
        let mut jobs = ai.running.lock().map_err(|_| "请求队列忙。")?;
        if jobs.len() >= 4 || jobs.contains_key(&request_id) {
            return Err("同时运行的请求过多。".into());
        }
        jobs.insert(request_id.clone(), notify.clone());
    }
    let operation = async {
        let response = request(&ai, &p, false)?
            .json(&body)
            .send()
            .await
            .map_err(|_| "连接失败或超时；请检查 API 地址、代理和网络。")?;
        if !response.status().is_success() {
            return Err(format!(
                "API 返回 HTTP {}。请检查密钥、模型权限、额度和请求大小。",
                response.status().as_u16()
            ));
        }
        let mut stream = response.bytes_stream();
        let mut buffer = Vec::new();
        let mut data = String::new();
        let mut total = 0usize;
        while let Some(chunk) = tokio::time::timeout(Duration::from_secs(60), stream.next())
            .await
            .map_err(|_| "服务商超过 60 秒没有响应。")?
        {
            let bytes = chunk.map_err(|_| "响应连接中断；已收到的内容已保留。")?;
            buffer.extend_from_slice(&bytes);
            if buffer.len() > 2 * 1024 * 1024 {
                return Err("流式事件过大。".into());
            }
            while let Some(end) = buffer.iter().position(|&b| b == b'\n') {
                let line = String::from_utf8(buffer.drain(..=end).collect())
                    .map_err(|_| "API 响应不是有效 UTF-8。")?;
                let line = line.trim_end_matches(['\r', '\n']);
                if line.is_empty() {
                    if !data.is_empty() {
                        total += data.len();
                        if total > 8 * 1024 * 1024 {
                            return Err("响应超过 8 MB。".into());
                        }
                        on_event
                            .send(WireEvent {
                                data: std::mem::take(&mut data),
                            })
                            .map_err(|_| "对话窗口已关闭。")?;
                    }
                } else if let Some(part) = line.strip_prefix("data:") {
                    if data.len() + part.len() > 2 * 1024 * 1024 {
                        return Err("流式事件过大。".into());
                    }
                    if !data.is_empty() {
                        data.push('\n');
                    }
                    data.push_str(part.strip_prefix(' ').unwrap_or(part));
                }
            }
        }
        if !buffer.is_empty() {
            let line = String::from_utf8(buffer).map_err(|_| "API 响应不是有效 UTF-8。")?;
            if let Some(part) = line.strip_prefix("data:") {
                data.push_str(part.trim());
            }
        }
        if !data.is_empty() {
            on_event
                .send(WireEvent { data })
                .map_err(|_| "对话窗口已关闭。")?;
        }
        Ok(())
    };
    let result =
        tokio::select! { value=operation=>value, _=notify.notified()=>Err("已停止生成。".into()) };
    if let Ok(mut jobs) = ai.running.lock() {
        jobs.remove(&request_id);
    }
    result
}
#[cfg(test)]
mod tests {
    use super::*;
    fn p(url: &str) -> Provider {
        Provider {
            id: "test".into(),
            name: "Test".into(),
            protocol: "openai".into(),
            base_url: url.into(),
            model: "test".into(),
            vision: false,
            context_chars: 10000,
            auth: String::new(),
            has_key: false,
        }
    }
    #[test]
    fn endpoint_security() {
        assert!(root(&p("http://example.com/v1")).is_err());
        assert!(root(&p("https://key@api.example.com")).is_err());
        assert!(root(&p("https://api.example.com?key=x")).is_err());
        assert_eq!(
            endpoint(&p("http://127.0.0.1:1234/v1/"), false)
                .unwrap()
                .as_str(),
            "http://127.0.0.1:1234/v1/chat/completions"
        );
    }
    #[test]
    fn local_store_survives_reopen() {
        let path =
            std::env::temp_dir().join(format!("smartreader-ai-{}.sqlite", std::process::id()));
        {
            let ai = Ai::new(&path).unwrap();
            ai.put(
                "conversations",
                "test",
                &serde_json::json!({"id":"test","text":"持久会话"}),
            )
            .unwrap();
        }
        let ai = Ai::new(&path).unwrap();
        assert_eq!(ai.list("conversations").unwrap()[0]["text"], "持久会话");
        drop(ai);
        let _ = std::fs::remove_file(path);
    }
}
