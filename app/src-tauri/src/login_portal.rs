//! Starting at login from a Flatpak (Settings › General). The autostart plugin writes its entry
//! inside the sandbox, where the desktop never looks. A Flatpak asks the Background portal
//! instead, which writes the entry on the host (`flatpak run --command=mail-app …`) once the
//! desktop allows it (some ask the user). The sandbox can't see that entry, so the choice is
//! also kept here (`start-at-login` in the app's data folder), for Settings to show.

use std::path::Path;

const FLAG: &str = "start-at-login";

pub fn is_enabled(dir: &Path) -> bool {
    dir.join(FLAG).exists()
}

/// `arg`: what the app is started with at login (`--at-login`).
pub fn set(dir: &Path, on: bool, arg: &str) -> Result<(), String> {
    let allowed = portal::request(on, arg).map_err(|e| {
        format!(
            "Couldn’t ask the system to start Email at login: {e}. The desktop portal \
             (xdg-desktop-portal) may not be running, or may not offer starting apps at login."
        )
    })?;
    if on && !allowed {
        return Err("Starting Email at login wasn’t allowed: the request was declined, or Email \
                    isn’t allowed to run in the background in your system’s settings (allow it \
                    there, then turn this on again)."
            .into());
    }
    let flag = dir.join(FLAG);
    if on {
        std::fs::create_dir_all(dir)
            .and_then(|()| std::fs::write(&flag, b""))
            .map_err(|e| format!("Started at login, but couldn’t note it in {}: {e}", dir.display()))
    } else {
        match std::fs::remove_file(&flag) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                Err(format!("Not started at login now, but couldn’t note it in {}: {e}", dir.display()))
            }
            _ => Ok(()),
        }
    }
}

/// Where the portal answers a request: the caller's bus name without its ':' and with '_' for
/// each '.', then the token (the Request interface's documentation).
fn request_path(unique_name: &str, token: &str) -> String {
    let sender = unique_name.trim_start_matches(':').replace('.', "_");
    format!("/org/freedesktop/portal/desktop/request/{sender}/{token}")
}

/// The portal's answer: 0 is granted (1 declined, 2 ended otherwise). An answer without
/// `autostart` is taken as what was asked.
fn allowed(response: u32, autostart: Option<bool>, wanted: bool) -> bool {
    response == 0 && autostart.unwrap_or(wanted) == wanted
}

mod portal {
    use std::collections::HashMap;

    use futures_lite::StreamExt;
    use zbus::{OwnedVariant, Variant};

    const REQUEST: &str = "org.freedesktop.portal.Request";

    /// Ask for starting at login (or not), and wait for the answer: whether it was allowed.
    pub fn request(autostart: bool, arg: &str) -> zbus::Result<bool> {
        zbus::block_on(async {
            let c = zbus::Connection::session().await?;
            let name = c.unique_name().map(|n| n.to_string()).unwrap_or_default();
            let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
            let token = format!("email_{}_{nanos}", std::process::id());
            let path = super::request_path(&name, &token);
            // Listening before asking: an answer given at once isn't missed.
            let rule = zbus::MatchRule::builder()
                .msg_type(zbus::message::Type::Signal)
                .interface(REQUEST)
                .member("Response")
                .path(path.as_str())
                .build()?;
            zbus::fdo::DBusProxy::new(&c).await?.add_match_rule(rule).await?;
            let mut stream = zbus::MessageStream::from(&c);
            let options: HashMap<&str, Variant<'_>> = HashMap::from([
                ("handle_token", Variant::from(token.as_str())),
                ("reason", Variant::from("Open Email when you log in")),
                ("autostart", Variant::from(autostart)),
                ("commandline", Variant::from(vec!["mail-app", arg])),
                ("dbus-activatable", Variant::from(false)),
            ]);
            c.call_method(
                Some("org.freedesktop.portal.Desktop"),
                "/org/freedesktop/portal/desktop",
                Some("org.freedesktop.portal.Background"),
                "RequestBackground",
                &("", options),
            )
            .await?;
            while let Some(msg) = stream.next().await {
                let Ok(msg) = msg else { continue };
                let header = msg.header();
                if header.member().is_none_or(|m| m != "Response") || header.path().is_none_or(|p| p.as_str() != path) {
                    continue;
                }
                let (response, results): (u32, HashMap<String, OwnedVariant>) = msg.body().deserialize()?;
                let granted = results.get("autostart").and_then(|v| bool::try_from(&**v).ok());
                return Ok(super::allowed(response, granted, autostart));
            }
            Ok(false)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_answer_comes_on_a_path_made_from_the_bus_name() {
        assert_eq!(request_path(":1.42", "email_7_9"), "/org/freedesktop/portal/desktop/request/1_42/email_7_9");
    }

    #[test]
    fn only_a_granted_answer_with_what_was_asked_counts() {
        assert!(allowed(0, Some(true), true));
        assert!(allowed(0, None, true));
        assert!(allowed(0, Some(false), false));
        assert!(!allowed(0, Some(false), true));
        assert!(!allowed(1, Some(true), true));
        assert!(!allowed(2, None, true));
    }

    #[test]
    fn the_choice_is_kept_in_the_data_folder() {
        let dir = std::env::temp_dir().join(format!("email-login-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        assert!(!is_enabled(&dir));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(FLAG), b"").unwrap();
        assert!(is_enabled(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
