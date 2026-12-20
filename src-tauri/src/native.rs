use serde_json::{json, Value};

pub async fn dispatch(message: &Value) -> Result<Value, String> {
    let value = &message["value"];
    match message["name"].as_str().unwrap_or("") {
        "dialogOpen" | "dialogSave" => {
            let save = message["name"] == "dialogSave"; let options = value.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let mut dialog = rfd::FileDialog::new();
                if let Some(name) = options["defaultPath"].as_str() { dialog = dialog.set_file_name(name); }
                if let Some(filters) = options["filters"].as_array() { for filter in filters {
                    let extensions: Vec<&str> = filter["extensions"].as_array().map(|a|a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
                    dialog = dialog.add_filter(filter["name"].as_str().unwrap_or("File"), &extensions);
                } }
                let selected = if save { dialog.save_file() } else { dialog.pick_file() };
                Ok(match selected { Some(path) => json!({"canceled":false,"filePath":path,"filePaths":[path]}), None => json!({"canceled":true,"filePaths":[]}) })
            }).await.map_err(|e|e.to_string())?
        }
        _ => Err("Unknown native operation".into())
    }
}

#[cfg(windows)]
pub fn deny_browser_permissions(window: &tauri::WebviewWindow) -> Result<(),String> {
    window.with_webview(move |view| unsafe {
        if let Ok(core)=view.controller().CoreWebView2() {
            let callback=webview2_com::PermissionRequestedEventHandler::create(Box::new(|_,args| {
                use webview2_com::Microsoft::Web::WebView2::Win32::*;
                if let Some(args) = args {
                    // Keep WebView2's user prompt for Atlas location requests only.
                    let mut kind = COREWEBVIEW2_PERMISSION_KIND_UNKNOWN_PERMISSION;
                    let mut uri = windows::core::PWSTR::null();
                    if args.PermissionKind(&mut kind).is_ok()
                        && kind == COREWEBVIEW2_PERMISSION_KIND_GEOLOCATION
                        && args.Uri(&mut uri).is_ok()
                    {
                        let source = webview2_com::take_pwstr(uri);
                        if url::Url::parse(&source).is_ok_and(|u| {
                            matches!(u.scheme(), "http" | "https") && u.host_str() == Some("tauri.localhost")
                                && u.port().is_none() && matches!(u.path(), "/" | "/Atlas-CHAT.html" | "/index.html")
                        }) {
                            return args.SetState(COREWEBVIEW2_PERMISSION_STATE_DEFAULT);
                        }
                    }
                    args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
                }
                Ok(())
            }));
            let mut token=0;let _=core.add_PermissionRequested(&callback,&mut token);
        }
    }).map_err(|e|e.to_string())
}
#[cfg(not(windows))]
pub fn deny_browser_permissions(_window: &tauri::WebviewWindow) -> Result<(),String> {Ok(())}

#[cfg(all(windows, debug_assertions))]
pub async fn cdp(window: &tauri::WebviewWindow, method: &str, params: Value) -> Result<Value,String> {
    use windows::core::{HSTRING, PCWSTR};
    let method = method.to_string(); let params = params.to_string();
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window.with_webview(move |view| unsafe {
        let callback = webview2_com::CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |status, result| {
            let result = status.map_err(|e|e.to_string()).and_then(|_|serde_json::from_str::<Value>(&result).map_err(|e|e.to_string()));
            let _ = sender.send(result); Ok(())
        }));
        let method = HSTRING::from(method); let params = HSTRING::from(params);
        if let Ok(core) = view.controller().CoreWebView2() { let _ = core.CallDevToolsProtocolMethod(PCWSTR(method.as_ptr()),PCWSTR(params.as_ptr()),&callback); }
    }).map_err(|e|e.to_string())?;
    tokio::time::timeout(std::time::Duration::from_secs(10),receiver).await.map_err(|_|"WebView2 operation timed out".to_string())?.map_err(|_|"WebView2 operation closed".to_string())?
}
#[cfg(all(not(windows), debug_assertions))]
pub async fn cdp(_window: &tauri::WebviewWindow, _method: &str, _params: Value) -> Result<Value,String> { Err("Browser diagnostics require Windows WebView2".into()) }
