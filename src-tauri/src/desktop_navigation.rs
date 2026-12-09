use url::Url;

#[derive(Debug, Clone, Copy, Eq, PartialEq)]
pub enum ExternalOpenDecision {
    /// Open in the system browser and deny a new WebView window / in-app navigation.
    OpenInSystemBrowser,
    /// Keep the request inside the app WebView (or ignore it).
    StayInApp,
    /// Deny without opening anything (loopback media / unknown schemes).
    Deny,
}

/// Classify a `window.open` / new-window URL for the desktop shell.
pub fn classify_new_window_url(url: &Url) -> ExternalOpenDecision {
    match url.scheme() {
        "http" | "https" => {
            if is_loopback_host(url) {
                ExternalOpenDecision::Deny
            } else {
                ExternalOpenDecision::OpenInSystemBrowser
            }
        }
        _ => ExternalOpenDecision::Deny,
    }
}

/// Classify a top-level WebView navigation URL.
pub fn classify_navigation_url(url: &Url, allow_dev_localhost: bool) -> ExternalOpenDecision {
    match url.scheme() {
        "tauri" | "about" => ExternalOpenDecision::StayInApp,
        "http" | "https" => {
            if is_app_webview_host(url, allow_dev_localhost) {
                ExternalOpenDecision::StayInApp
            } else if is_loopback_host(url) {
                ExternalOpenDecision::Deny
            } else {
                ExternalOpenDecision::OpenInSystemBrowser
            }
        }
        _ => ExternalOpenDecision::Deny,
    }
}

fn is_loopback_host(url: &Url) -> bool {
    matches!(
        url.host_str(),
        Some("127.0.0.1") | Some("localhost") | Some("[::1]") | Some("::1")
    )
}

fn is_app_webview_host(url: &Url, allow_dev_localhost: bool) -> bool {
    match url.host_str() {
        Some("tauri.localhost") => true,
        Some("localhost") if allow_dev_localhost => url.port() == Some(1420) || url.port().is_none(),
        Some("127.0.0.1") if allow_dev_localhost => url.port() == Some(1420),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(raw: &str) -> Url {
        Url::parse(raw).unwrap_or_else(|error| panic!("invalid url {raw}: {error}"))
    }

    #[test]
    fn new_window_opens_external_https_in_system_browser() {
        assert_eq!(
            classify_new_window_url(&parse("https://example.com/a")),
            ExternalOpenDecision::OpenInSystemBrowser
        );
    }

    #[test]
    fn new_window_denies_loopback_media_urls() {
        assert_eq!(
            classify_new_window_url(&parse(
                "http://127.0.0.1:4123/media/file?path=%2Fvault%2Fa.png&token=secret"
            )),
            ExternalOpenDecision::Deny
        );
        assert_eq!(
            classify_new_window_url(&parse("http://localhost:4123/media/derive?path=x")),
            ExternalOpenDecision::Deny
        );
    }

    #[test]
    fn navigation_allows_tauri_and_dev_frontend() {
        assert_eq!(
            classify_navigation_url(&parse("tauri://localhost/index.html"), true),
            ExternalOpenDecision::StayInApp
        );
        assert_eq!(
            classify_navigation_url(&parse("http://localhost:1420/item/note"), true),
            ExternalOpenDecision::StayInApp
        );
        assert_eq!(
            classify_navigation_url(&parse("http://tauri.localhost/"), false),
            ExternalOpenDecision::StayInApp
        );
        assert_eq!(
            classify_navigation_url(&parse("about:blank"), false),
            ExternalOpenDecision::StayInApp
        );
    }

    #[test]
    fn navigation_opens_external_https_and_denies_host_loopback() {
        assert_eq!(
            classify_navigation_url(&parse("https://example.com"), false),
            ExternalOpenDecision::OpenInSystemBrowser
        );
        assert_eq!(
            classify_navigation_url(
                &parse("http://127.0.0.1:5555/media/file?path=a&token=t"),
                true
            ),
            ExternalOpenDecision::Deny
        );
    }
}
