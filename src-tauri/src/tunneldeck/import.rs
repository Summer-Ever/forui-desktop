//! 旧版 cloudflared 配置的扫描、受限解析与导入。
//!
//! 扫描 `%USERPROFILE%\.cloudflared\config.yml`、同目录的 `config*.yml` 备份，
//! 以及 `%APPDATA%` / `%LOCALAPPDATA%` 下的 `cloudflared\config.yml`。
//! 解析器只认识 `tunnel` / `credentials-file` / `ingress`（`hostname` / `service` / `path`），
//! 其余键逐条记 warning，不引入 YAML 依赖。

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::AppHandle;

use super::detect;
use super::store::{self, DeckState};
use super::types::{
    ImportCandidate, ImportMode, ImportOptions, ImportReport, ImportSelection, LegacyConfigKind,
    TunnelInfo, TunnelRoute,
};

// ---------------------------------------------------------------------------
// 对外入口
// ---------------------------------------------------------------------------

/// 扫描本机的旧版 cloudflared 配置（只读，不写盘）。
pub fn scan(state: &DeckState) -> Vec<ImportCandidate> {
    let mut seen: Vec<String> = Vec::new();
    let mut candidates = Vec::new();
    for (path, kind) in collect_config_files() {
        let key = normalize_path(&path);
        if seen.contains(&key) {
            continue;
        }
        seen.push(key);
        candidates.push(build_candidate(state, &path, kind));
    }
    candidates.sort_by(|left, right| {
        kind_rank(left.kind)
            .cmp(&kind_rank(right.kind))
            .then_with(|| right.modified_ms.cmp(&left.modified_ms))
            .then_with(|| left.path.cmp(&right.path))
    });
    candidates
}

/// 把选中的旧配置导入 TunnelDeck。幂等：同一文件再次导入且内容未变时计为 skipped。
pub fn import(
    app: &AppHandle,
    state: &mut DeckState,
    selections: &[ImportSelection],
    options: &ImportOptions,
) -> Result<ImportReport, String> {
    store::ensure_loaded(state)?;
    if selections.is_empty() {
        return Err("请至少选择一个配置文件".to_string());
    }
    let mode = options.mode;
    let backup_path = backup_tunnels_json(state)?;
    let mut report = ImportReport {
        backup_path: backup_path.clone(),
        ..ImportReport::default()
    };
    let now = store::iso_now();

    for selection in selections {
        let source = PathBuf::from(store::expand_env(&selection.path));
        if !source.is_file() {
            report.failed += 1;
            report
                .warnings
                .push(format!("{} 不存在或不是文件", source.display()));
            continue;
        }
        let raw = match fs::read_to_string(&source) {
            Ok(raw) => raw,
            Err(err) => {
                report.failed += 1;
                report
                    .warnings
                    .push(format!("{} 读取失败：{err}", source.display()));
                continue;
            }
        };
        let parsed = parse_config(&raw);
        if let Some(error) = &parsed.error {
            report.failed += 1;
            report
                .warnings
                .push(format!("{} 解析失败：{error}", source.display()));
            continue;
        }
        let label = file_label(&source);
        for warning in &parsed.warnings {
            report.warnings.push(format!("{label}：{warning}"));
        }

        let fingerprint = fingerprint_of(&source);
        let credentials = parsed.credentials_file.clone();
        // 源文件没有兜底规则时保留 None：写入时按默认 http_status:404 渲染，
        // 引用模式也不用凭空造出一条「自定义兜底」。
        let catch_all = parsed.catch_all.clone();
        let credentials_exists = store::credentials_exist(&credentials);

        match find_existing(state, &source, parsed.tunnel.as_deref()) {
            Some(index) => {
                let target_config = target_config_for(state, mode, &source, index);
                let tunnel = &state.tunnels[index];
                let unchanged = tunnel.import_fingerprint.as_deref()
                    == Some(fingerprint.as_str())
                    && tunnel.catch_all == catch_all
                    && tunnel.credentials_file == credentials
                    && same_path(Some(tunnel.config_path.as_str()), &target_config)
                    && routes_equal(&tunnel.routes, &parsed.routes);
                if unchanged {
                    report.skipped += 1;
                    continue;
                }
                {
                    let tunnel = &mut state.tunnels[index];
                    tunnel.managed = mode == ImportMode::Copy;
                    if let Some(uuid) = parsed
                        .tunnel
                        .as_deref()
                        .map(str::trim)
                        .filter(|value| !value.is_empty())
                    {
                        tunnel.uuid = uuid.to_string();
                    }
                    tunnel.config_path = target_config.to_string_lossy().to_string();
                    tunnel.credentials_file = credentials.clone();
                    tunnel.routes = parsed.routes.clone();
                    tunnel.catch_all = catch_all.clone();
                    tunnel.imported_from = Some(source.to_string_lossy().to_string());
                    tunnel.imported_at = Some(now.clone());
                    tunnel.import_fingerprint = Some(fingerprint.clone());
                    tunnel.credentials_exists = credentials_exists;
                }
                if mode == ImportMode::Copy {
                    let tunnel = state.tunnels[index].clone();
                    write_imported_config(state, &tunnel, &source, &now)?;
                }
                report.updated += 1;
                let tunnel = state.tunnels[index].clone();
                if !tunnel.credentials_exists {
                    report.credentials_missing.push(tunnel.name.clone());
                }
                report.tunnels.push(tunnel);
            }
            None => {
                let id = store::new_id("td");
                let name = unique_name(state, &suggest_name(&source, parsed.tunnel.as_deref()));
                let config_path = if mode == ImportMode::Copy {
                    state
                        .paths
                        .tunnels_dir()
                        .join(format!("{}.yml", store::sanitize_file_name(&id)))
                } else {
                    source.clone()
                };
                let log_path = state.paths.log_file(&format!(
                    "{}-{}",
                    store::sanitize_file_name(&name),
                    &id[..8.min(id.len())]
                ));
                let tunnel = TunnelInfo {
                    id: id.clone(),
                    name: name.clone(),
                    uuid: parsed
                        .tunnel
                        .clone()
                        .map(|value| value.trim().to_string())
                        .unwrap_or_default(),
                    managed: mode == ImportMode::Copy,
                    config_path: config_path.to_string_lossy().to_string(),
                    credentials_file: credentials.clone(),
                    routes: parsed.routes.clone(),
                    auto_start: false,
                    started_at: None,
                    last_error: None,
                    pid: None,
                    remote_connections: 0,
                    state: super::types::TunnelRunState::Stopped,
                    created_at: now.clone(),
                    log_path: log_path.to_string_lossy().to_string(),
                    catch_all: catch_all.clone(),
                    imported_from: Some(source.to_string_lossy().to_string()),
                    imported_at: Some(now.clone()),
                    import_fingerprint: Some(fingerprint.clone()),
                    credentials_exists,
                };
                if mode == ImportMode::Copy {
                    write_imported_config(state, &tunnel, &source, &now)?;
                }
                if !credentials_exists {
                    report.credentials_missing.push(name);
                }
                state.tunnels.push(tunnel.clone());
                report.created += 1;
                report.tunnels.push(tunnel);
            }
        }
    }

    if report.created > 0 || report.updated > 0 {
        store::save_tunnels(state)?;
    }

    // 导入后顺手探测 cloudflared 与凭据，报告里给出结论（失败不影响导入结果）。
    let status = detect::cached_status(app, state);
    report.cloudflared_path = status.path.filter(|path| Path::new(path).is_file());
    match report.cloudflared_path.as_ref() {
        Some(path) => report
            .warnings
            .push(format!("已探测到 cloudflared：{path}")),
        None => report
            .warnings
            .push("未探测到 cloudflared，导入完成后需要在设置中指定路径".to_string()),
    }
    for tunnel in &mut report.tunnels {
        tunnel.credentials_exists = store::credentials_exist(&tunnel.credentials_file);
    }
    if !report.credentials_missing.is_empty() {
        report.warnings.push(format!(
            "以下隧道缺少凭据文件，启动会被拒绝：{}",
            report.credentials_missing.join("、")
        ));
    }
    Ok(report)
}

// ---------------------------------------------------------------------------
// 扫描
// ---------------------------------------------------------------------------

fn collect_config_files() -> Vec<(PathBuf, LegacyConfigKind)> {
    let mut out: Vec<(PathBuf, LegacyConfigKind)> = Vec::new();
    if let Some(home) = user_profile() {
        let dir = home.join(".cloudflared");
        for path in config_files_in(&dir, true) {
            out.push((path.clone(), classify(&path)));
        }
    }
    for variable in ["APPDATA", "LOCALAPPDATA"] {
        let Some(base) = std::env::var_os(variable) else {
            continue;
        };
        let dir = PathBuf::from(base).join("cloudflared");
        for path in config_files_in(&dir, false) {
            out.push((path.clone(), classify(&path)));
        }
    }
    out
}

fn config_files_in(dir: &Path, include_backups: bool) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
            continue;
        };
        let lower = name.to_ascii_lowercase();
        if matches!(lower.as_str(), "config.yml" | "config.yaml") {
            out.push(path);
            continue;
        }
        if !include_backups {
            continue;
        }
        let yaml_like = lower.ends_with(".yml") || lower.ends_with(".yaml");
        if lower.starts_with("config") && yaml_like {
            out.push(path);
        }
    }
    out
}

fn classify(path: &Path) -> LegacyConfigKind {
    let name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if matches!(name.as_str(), "config.yml" | "config.yaml") {
        return LegacyConfigKind::Main;
    }
    if name.starts_with("config") {
        return LegacyConfigKind::Backup;
    }
    LegacyConfigKind::Other
}

fn kind_rank(kind: LegacyConfigKind) -> u8 {
    match kind {
        LegacyConfigKind::Main => 0,
        LegacyConfigKind::Backup => 1,
        LegacyConfigKind::Other => 2,
    }
}

fn build_candidate(state: &DeckState, path: &Path, kind: LegacyConfigKind) -> ImportCandidate {
    let meta = fs::metadata(path).ok();
    let size = meta.as_ref().map(|meta| meta.len()).unwrap_or(0);
    let modified_ms = meta
        .as_ref()
        .and_then(|meta| meta.modified().ok())
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0);

    let mut parsed = match fs::read_to_string(path) {
        Ok(raw) => parse_config(&raw),
        Err(err) => ParsedConfig {
            error: Some(format!("读取失败: {err}")),
            ..ParsedConfig::default()
        },
    };

    // 旧配置常常省略 credentials-file，cloudflared 会按 <uuid>.json 在同目录找。
    if parsed.credentials_file.is_none() {
        if let Some(uuid) = parsed
            .tunnel
            .as_deref()
            .map(str::trim)
            .filter(|value| uuid_like(value))
        {
            if let Some(dir) = path.parent() {
                let inferred = dir.join(format!("{uuid}.json"));
                if inferred.is_file() {
                    parsed.warnings.push(format!(
                        "未配置 credentials-file，已推断同目录凭据 {}",
                        inferred.display()
                    ));
                    parsed.credentials_file = Some(inferred.to_string_lossy().to_string());
                }
            }
        }
    }

    let credentials_exists = store::credentials_exist(&parsed.credentials_file);
    let already_imported = state.tunnels.iter().any(|tunnel| {
        same_path(tunnel.imported_from.as_deref(), path)
            || same_path(Some(tunnel.config_path.as_str()), path)
            || parsed
                .tunnel
                .as_deref()
                .map(|uuid| {
                    !tunnel.uuid.trim().is_empty()
                        && tunnel.uuid.trim().eq_ignore_ascii_case(uuid.trim())
                })
                .unwrap_or(false)
    });
    if !already_imported && !credentials_exists {
        parsed
            .warnings
            .push("未找到凭据文件，导入后需要手动补全才能启动".to_string());
    }

    ImportCandidate {
        path: path.to_string_lossy().to_string(),
        kind,
        size,
        modified_ms,
        tunnel: parsed.tunnel.clone(),
        name: Some(suggest_name(path, parsed.tunnel.as_deref())),
        uuid: parsed.tunnel.clone(),
        credentials_file: parsed.credentials_file.clone(),
        credentials_exists,
        route_count: parsed.routes.len(),
        routes: parsed.routes.clone(),
        catch_all: parsed.catch_all.clone(),
        warnings: parsed.warnings.clone(),
        already_imported,
        parse_error: parsed.error.clone(),
        default_selected: kind == LegacyConfigKind::Main && parsed.error.is_none(),
    }
}

// ---------------------------------------------------------------------------
// 受限 YAML 解析
// ---------------------------------------------------------------------------

#[derive(Default, Debug)]
struct ParsedConfig {
    tunnel: Option<String>,
    credentials_file: Option<String>,
    routes: Vec<TunnelRoute>,
    catch_all: Option<String>,
    warnings: Vec<String>,
    error: Option<String>,
}

#[derive(Debug)]
struct PendingIngress {
    line: usize,
    hostname: Option<String>,
    service: Option<String>,
    path: Option<String>,
}

fn parse_config(raw: &str) -> ParsedConfig {
    let mut parsed = ParsedConfig::default();
    let mut in_ingress = false;
    let mut items: Vec<PendingIngress> = Vec::new();
    let mut current: Option<PendingIngress> = None;
    let mut tab_warned = false;
    let mut saw_ingress = false;

    // 空文件/纯注释文件在旧逻辑里会得到一个「空候选」：没有规则也没有错误，
    // 预览卡片看起来像坏了。这里直接给 parse_error，让界面显示可读的原因。
    let has_content = raw
        .trim_start_matches('\u{feff}')
        .lines()
        .any(|line| !strip_comment(line).trim().is_empty());
    if !has_content {
        parsed.error = Some("文件为空或只有注释，没有可解析的 YAML 内容".to_string());
        return parsed;
    }

    for (index, raw_line) in raw.split('\n').enumerate() {
        let line_no = index + 1;
        let line = raw_line.trim_end_matches('\r');
        let line = if line_no == 1 {
            line.strip_prefix('\u{feff}').unwrap_or(line)
        } else {
            line
        };
        let without_comment = strip_comment(line);
        let trimmed = without_comment.trim();
        if trimmed.is_empty() {
            continue;
        }
        let indent_text = &without_comment[..without_comment.len() - without_comment.trim_start().len()];
        if indent_text.contains('\t') && !tab_warned {
            parsed
                .warnings
                .push(format!("第 {line_no} 行使用 Tab 缩进，已按空格处理"));
            tab_warned = true;
        }
        let indent = indent_text.len();

        if indent == 0 {
            if let Some(item) = current.take() {
                items.push(item);
            }
            let Some((key, value)) = split_kv(trimmed) else {
                parsed
                    .warnings
                    .push(format!("第 {line_no} 行无法解析：{trimmed}"));
                continue;
            };
            match key.to_ascii_lowercase().as_str() {
                "tunnel" => parsed.tunnel = scalar(value),
                "credentials-file" | "credentials_file" => {
                    parsed.credentials_file = scalar(value)
                }
                "ingress" => {
                    in_ingress = true;
                    saw_ingress = true;
                    if !value.trim().is_empty() {
                        parsed.warnings.push(format!(
                            "第 {line_no} 行 ingress 不是块写法，已忽略其值"
                        ));
                    }
                }
                _ => parsed
                    .warnings
                    .push(format!("忽略不支持的顶层键：{key}")),
            }
            continue;
        }

        if !in_ingress {
            parsed
                .warnings
                .push(format!("第 {line_no} 行不在 ingress 下，已忽略"));
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix('-') {
            if let Some(item) = current.take() {
                items.push(item);
            }
            let mut item = PendingIngress {
                line: line_no,
                hostname: None,
                service: None,
                path: None,
            };
            let rest = rest.trim();
            if !rest.is_empty() {
                apply_ingress_kv(&mut item, rest, &mut parsed.warnings);
            }
            current = Some(item);
        } else {
            match current.as_mut() {
                Some(item) => apply_ingress_kv(item, trimmed, &mut parsed.warnings),
                None => parsed
                    .warnings
                    .push(format!("第 {line_no} 行缺少 `- ` 前缀，已忽略")),
            }
        }
    }
    if let Some(item) = current.take() {
        items.push(item);
    }

    if !saw_ingress {
        parsed.warnings.push("没有 ingress 段，导入后只有兜底规则".to_string());
    }
    if parsed.tunnel.is_none() {
        parsed
            .warnings
            .push("缺少 tunnel 标识（本地手写/未绑定隧道）".to_string());
    }

    for item in items {
        finalize_ingress(item, &mut parsed);
    }
    if parsed.catch_all.is_none() {
        parsed
            .warnings
            .push("缺少兜底规则，导入时会自动补 http_status:404".to_string());
    }
    // 既没有 tunnel 也没有 ingress：多半不是 cloudflared 配置（JSON、普通文本等）。
    // 给出 parse_error，避免预览卡片只剩一行空白。
    if parsed.tunnel.is_none() && !saw_ingress && parsed.routes.is_empty() {
        parsed.error =
            Some("未识别到 tunnel / ingress 结构，文件可能不是 cloudflared 配置".to_string());
    }
    parsed
}

fn apply_ingress_kv(item: &mut PendingIngress, line: &str, warnings: &mut Vec<String>) {
    let Some((key, value)) = split_kv(line) else {
        warnings.push(format!("第 {} 行无法解析：{line}", item.line));
        return;
    };
    let key = key.trim();
    match key.to_ascii_lowercase().as_str() {
        "hostname" => item.hostname = scalar(value),
        "service" => item.service = scalar(value),
        "path" => item.path = scalar(value),
        _ => warnings.push(format!(
            "第 {} 行忽略不支持的 ingress 键：{key}",
            item.line
        )),
    }
}

fn finalize_ingress(item: PendingIngress, parsed: &mut ParsedConfig) {
    let hostname = item
        .hostname
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let service = item.service.unwrap_or_default().trim().to_string();
    if service.is_empty() {
        if !hostname.is_empty() {
            parsed
                .warnings
                .push(format!("第 {} 条 ingress 缺少 service，已忽略", item.line));
        }
        return;
    }
    if hostname.is_empty() {
        if is_catch_all_service(&service) {
            match parsed.catch_all {
                None => parsed.catch_all = Some(service),
                Some(_) => parsed
                    .warnings
                    .push(format!("第 {} 条 ingress 是多余的兜底规则，已忽略", item.line)),
            }
        } else {
            parsed.warnings.push(format!(
                "第 {} 条 ingress 缺少 hostname，已忽略（无 hostname 时仅支持 http_status:* 兜底）",
                item.line
            ));
        }
        return;
    }
    let mut path = item
        .path
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    if let Some(prefix) = path.as_ref() {
        if !prefix.starts_with('/') {
            parsed.warnings.push(format!(
                "第 {} 条 ingress 的 path 必须以 / 开头，已忽略该 path",
                item.line
            ));
            path = None;
        } else if prefix.chars().any(char::is_whitespace) {
            parsed.warnings.push(format!(
                "第 {} 条 ingress 的 path 含空格，已忽略该 path",
                item.line
            ));
            path = None;
        }
    }
    let duplicated = parsed
        .routes
        .iter()
        .any(|route| route.hostname == hostname && route.path == path);
    if duplicated {
        parsed.warnings.push(format!(
            "第 {} 条 ingress 与已有规则重复（{hostname}{}），已忽略",
            item.line,
            path.clone().unwrap_or_default()
        ));
        return;
    }
    parsed.routes.push(TunnelRoute {
        id: store::new_id("rt"),
        hostname,
        service,
        path,
    });
}

fn is_catch_all_service(service: &str) -> bool {
    let lower = service.trim().to_ascii_lowercase();
    lower.starts_with("http_status:")
}

fn split_kv(line: &str) -> Option<(&str, &str)> {
    let index = line.find(':')?;
    let key = line[..index].trim();
    if key.is_empty() {
        return None;
    }
    Some((key, &line[index + 1..]))
}

/// 去掉行尾注释：`#` 前必须是行首或空白，且不在引号内。
fn strip_comment(line: &str) -> &str {
    let bytes = line.as_bytes();
    let mut quote: Option<u8> = None;
    for (index, byte) in bytes.iter().enumerate() {
        match quote {
            Some(active) if *byte == active => quote = None,
            Some(_) => {}
            None => match *byte {
                b'\'' | b'"' => quote = Some(*byte),
                b'#' if index == 0 || bytes[index - 1].is_ascii_whitespace() => {
                    return &line[..index];
                }
                _ => {}
            },
        }
    }
    line
}

fn unquote(value: &str) -> String {
    let bytes = value.as_bytes();
    if bytes.len() >= 2 {
        let first = bytes[0];
        let last = bytes[bytes.len() - 1];
        if first == last && (first == b'\'' || first == b'"') {
            let inner = &value[1..value.len() - 1];
            if first == b'\'' {
                return inner.replace("''", "'");
            }
            return inner.replace("\\\"", "\"").replace("\\\\", "\\");
        }
    }
    value.to_string()
}

fn scalar(value: &str) -> Option<String> {
    let text = value.trim();
    if text.is_empty() || matches!(text, "~" | "null" | "Null" | "NULL") {
        return None;
    }
    let unquoted = unquote(text);
    Some(expand_home(unquoted.trim()))
}

fn expand_home(value: &str) -> String {
    let expanded = if value == "~" {
        user_profile()
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_else(|| value.to_string())
    } else if let Some(rest) = value.strip_prefix("~/").or_else(|| value.strip_prefix("~\\")) {
        match user_profile() {
            Some(home) => format!("{}\\{}", home.to_string_lossy(), rest.replace('/', "\\")),
            None => value.to_string(),
        }
    } else {
        value.to_string()
    };
    store::expand_env(&expanded)
}

// ---------------------------------------------------------------------------
// 幂等 / 命名 / 备份
// ---------------------------------------------------------------------------

fn find_existing(state: &DeckState, source: &Path, uuid: Option<&str>) -> Option<usize> {
    let wanted = uuid
        .map(|value| value.trim().to_ascii_lowercase())
        .filter(|value| !value.is_empty());
    state.tunnels.iter().position(|tunnel| {
        same_path(tunnel.imported_from.as_deref(), source)
            || same_path(Some(tunnel.config_path.as_str()), source)
            || wanted
                .as_deref()
                .map(|uuid| {
                    !tunnel.uuid.trim().is_empty()
                        && tunnel.uuid.trim().eq_ignore_ascii_case(uuid)
                })
                .unwrap_or(false)
    })
}

fn target_config_for(
    state: &DeckState,
    mode: ImportMode,
    source: &Path,
    index: usize,
) -> PathBuf {
    if mode == ImportMode::Reference {
        return source.to_path_buf();
    }
    let id = state.tunnels[index].id.clone();
    state
        .paths
        .tunnels_dir()
        .join(format!("{}.yml", store::sanitize_file_name(&id)))
}

fn write_imported_config(
    state: &DeckState,
    tunnel: &TunnelInfo,
    source: &Path,
    now: &str,
) -> Result<(), String> {
    let header = format!(
        "# 导入自 {} @ {now}\n# 由 Forui TunnelDeck 管理；手动修改会在下次保存时被覆盖。\n",
        source.display()
    );
    store::write_config_with_header(&state.paths, tunnel, &header)
}

fn backup_tunnels_json(state: &DeckState) -> Result<Option<String>, String> {
    let path = state.paths.tunnels_file();
    if !path.is_file() {
        return Ok(None);
    }
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let backup = path.with_file_name(format!("tunnels.json.bak-{stamp}"));
    fs::copy(&path, &backup).map_err(|err| format!("备份 tunnels.json 失败：{err}"))?;
    Ok(Some(backup.to_string_lossy().to_string()))
}

fn fingerprint_of(path: &Path) -> String {
    let Ok(meta) = fs::metadata(path) else {
        return String::new();
    };
    let modified = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    format!("{}:{}", meta.len(), modified)
}

fn routes_equal(left: &[TunnelRoute], right: &[TunnelRoute]) -> bool {
    left.len() == right.len()
        && left.iter().zip(right.iter()).all(|(left, right)| {
            left.hostname == right.hostname
                && left.service == right.service
                && left.path == right.path
        })
}

fn suggest_name(source: &Path, uuid: Option<&str>) -> String {
    let name = source
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("config.yml")
        .to_ascii_lowercase();
    let cleaned: String = name
        .replace("config", "")
        .replace(".yml", "")
        .replace(".yaml", "")
        .replace(".bak", "")
        .trim_matches(|ch: char| ch == '-' || ch == '.' || ch == '_' || ch.is_whitespace())
        .to_string();
    let mut base = if cleaned.is_empty() {
        "默认配置".to_string()
    } else {
        format!("config-{cleaned}")
    };
    if let Some(uuid) = uuid
        .map(str::trim)
        .filter(|value| !value.is_empty() && !base.contains("默认配置"))
    {
        base = format!("{base}-{}", &uuid[..uuid.len().min(8)]);
    }
    let trimmed: String = base.chars().take(40).collect();
    if trimmed.chars().count() < 2 {
        "导入配置".to_string()
    } else {
        trimmed
    }
}

fn unique_name(state: &DeckState, base: &str) -> String {
    let mut candidate = base.to_string();
    let mut index = 2;
    while state
        .tunnels
        .iter()
        .any(|tunnel| tunnel.name.eq_ignore_ascii_case(&candidate))
    {
        let suffix = format!("-{index}");
        let keep = 40usize.saturating_sub(suffix.chars().count());
        let head: String = base.chars().take(keep).collect();
        candidate = format!("{head}{suffix}");
        index += 1;
        if index > 999 {
            break;
        }
    }
    candidate
}

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

fn user_profile() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(PathBuf::from))
}

fn normalize_path(path: &Path) -> String {
    path.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

fn same_path(value: Option<&str>, path: &Path) -> bool {
    let Some(value) = value else {
        return false;
    };
    let expanded = store::expand_env(value);
    let left = normalize_path(Path::new(&expanded));
    !left.is_empty() && left == normalize_path(path)
}

fn file_label(path: &Path) -> String {
    path.file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("config.yml")
        .to_string()
}

fn uuid_like(value: &str) -> bool {
    let compact: Vec<char> = value.chars().filter(|ch| *ch != '-').collect();
    compact.len() == 32 && compact.iter().all(|ch| ch.is_ascii_hexdigit())
}

// ---------------------------------------------------------------------------
// 测试：形状取自本机真实的三种配置（主配置 / 旧备份 / 仅兜底）
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    const MAIN_CONFIG: &str = r#"tunnel: 6f1c2a9e-3b47-4d1a-9c62-8b0e5a7d4f21
credentials-file: C:\Users\32166\.cloudflared\6f1c2a9e-3b47-4d1a-9c62-8b0e5a7d4f21.json

ingress:
  - hostname: home.example.com
    service: http://localhost:3000
  - hostname: api.example.com
    service: http://localhost:8080
    path: /api
    originRequest:
      noTLSVerify: true
  - service: http_status:404
"#;

    const OLD_BACKUP: &str = r#"ingress:
  - hostname: media.example.com
    service: http://127.0.0.1:8096
"#;

    const CATCH_ALL_ONLY: &str = r#"# 早期版本只写了兜底
ingress:
  - service: http_status:503
"#;

    #[test]
    fn parses_main_config_like_real_file() {
        let parsed = parse_config(MAIN_CONFIG);
        assert!(parsed.error.is_none());
        assert_eq!(
            parsed.tunnel.as_deref(),
            Some("6f1c2a9e-3b47-4d1a-9c62-8b0e5a7d4f21")
        );
        assert_eq!(parsed.credentials_file.as_deref(), Some(
            "C:\\Users\\32166\\.cloudflared\\6f1c2a9e-3b47-4d1a-9c62-8b0e5a7d4f21.json"
        ));
        assert_eq!(parsed.routes.len(), 2);
        assert_eq!(parsed.routes[0].hostname, "home.example.com");
        assert_eq!(parsed.routes[0].service, "http://localhost:3000");
        assert_eq!(parsed.routes[1].path.as_deref(), Some("/api"));
        assert_eq!(parsed.routes[1].service, "http://localhost:8080");
        assert_eq!(parsed.catch_all.as_deref(), Some("http_status:404"));
        assert!(parsed
            .warnings
            .iter()
            .any(|warning| warning.contains("originRequest")));
    }

    #[test]
    fn parses_old_backup_without_tunnel() {
        let parsed = parse_config(OLD_BACKUP);
        assert!(parsed.tunnel.is_none());
        assert_eq!(parsed.routes.len(), 1);
        assert!(parsed
            .warnings
            .iter()
            .any(|warning| warning.contains("缺少 tunnel")));
        assert!(parsed
            .warnings
            .iter()
            .any(|warning| warning.contains("兜底")));
        assert!(parsed.catch_all.is_none());
    }

    #[test]
    fn parses_catch_all_only_config() {
        let parsed = parse_config(CATCH_ALL_ONLY);
        assert!(parsed.routes.is_empty());
        assert_eq!(parsed.catch_all.as_deref(), Some("http_status:503"));
        assert!(parsed.error.is_none());
    }

    #[test]
    fn handles_quotes_comments_crlf_and_bom() {
        let raw = concat!(
            "\u{feff}tunnel: 'My Tunnel' # 行尾注释\r\n",
            "ingress:\r\n",
            "  - hostname: \"A.Example.com\"\r\n",
            "    service: \"http://localhost:3000\" # 引号内的 # 不算注释\r\n",
            "  - service: http_status:404\r\n",
        );
        let parsed = parse_config(raw);
        assert_eq!(parsed.tunnel.as_deref(), Some("My Tunnel"));
        assert_eq!(parsed.routes[0].hostname, "a.example.com");
        assert_eq!(parsed.routes[0].service, "http://localhost:3000");
    }

    #[test]
    fn skips_duplicate_and_invalid_routes() {
        let raw = concat!(
            "tunnel: abc\n",
            "ingress:\n",
            "  - hostname: dup.example.com\n",
            "    service: http://localhost:1\n",
            "  - hostname: DUP.example.com\n",
            "    service: http://localhost:2\n",
            "  - hostname: localhost\n",
            "    service: http://localhost:3\n",
        );
        let parsed = parse_config(raw);
        assert_eq!(parsed.routes.len(), 2);
        assert!(parsed
            .warnings
            .iter()
            .any(|warning| warning.contains("重复")));
    }

    #[test]
    fn suggests_names_from_file_names() {
        assert_eq!(suggest_name(Path::new("config.yml"), None), "默认配置");
        assert_eq!(
            suggest_name(Path::new("config.yml.bak-20261205"), None),
            "config-20261205"
        );
        assert_eq!(
            suggest_name(Path::new("config-old.yml"), Some("6f1c2a9e-3b47")),
            "config-old-6f1c2a9e"
        );
    }

    #[test]
    fn rejects_empty_and_non_cloudflared_files() {
        let empty = parse_config("");
        assert!(empty.error.is_some());
        let comments = parse_config("# 只有注释\n\n   \n");
        assert!(comments
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("只有注释"));
        let foreign = parse_config("hello world\nsecond line\n");
        assert!(foreign.error.is_some());
        // 只有 tunnel、没有 ingress 仍算合法（导入后只有兜底规则）。
        assert!(parse_config("tunnel: abc\n").error.is_none());
    }

    #[test]
    fn fingerprints_and_paths_compare_case_insensitively() {
        let left = Path::new("C:\\Users\\32166\\.cloudflared\\config.yml");
        let right = Path::new("c:/users/32166/.cloudflared/CONFIG.YML");
        assert_eq!(normalize_path(left), normalize_path(right));
        assert!(uuid_like("6f1c2a9e-3b47-4d1a-9c62-8b0e5a7d4f21"));
        assert!(!uuid_like("local-config"));
    }
}
