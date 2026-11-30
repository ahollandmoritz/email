//! Starting at login on macOS: the app itself as a login item, through the system's own API
//! (SMAppService, macOS 13+). It shows in System Settings › General › Login Items, where it can
//! be switched off, and nothing is written to `~/Library/LaunchAgents`. (A launch agent written
//! there, as the autostart plugin does, is what security tools watch for as persistence, and
//! they flag every install that changes the program it starts.)
//!
//! A login item gets no arguments, so how the app was started is read from the launch's Apple
//! event instead: macOS marks the one sent to a login item (`keyAELaunchedAsLogInItem`).

use objc2::msg_send;
use objc2::rc::Retained;
use objc2_foundation::{NSAppleEventDescriptor, NSAppleEventManager};
use smappservice_rs::{AppService, ServiceStatus, ServiceType};

fn service() -> AppService {
    AppService::new(ServiceType::MainApp)
}

/// Whether the app is set to open at login (also when the user has still to allow it in System
/// Settings: it's on as far as the app goes).
pub fn is_enabled() -> bool {
    matches!(service().status(), ServiceStatus::Enabled | ServiceStatus::RequiresApproval)
}

pub fn set(on: bool) -> Result<(), String> {
    let s = service();
    let result = if on {
        s.register()
    } else if matches!(s.status(), ServiceStatus::NotRegistered | ServiceStatus::NotFound) {
        Ok(())
    } else {
        s.unregister()
    };
    result.map_err(|e| format!("Couldn't change starting at login: {e}"))?;
    if on && s.status() == ServiceStatus::RequiresApproval {
        // Switched off for this app in System Settings before: only the user can allow it again.
        AppService::open_system_settings_login_items();
    }
    Ok(())
}

/// `keyAEPropData` and `keyAELaunchedAsLogInItem` (AERegistry.h): the launch event's
/// property, and the value it has for a login item.
const KEY_AE_PROP_DATA: u32 = u32::from_be_bytes(*b"prdt");
const LAUNCHED_AS_LOGIN_ITEM: u32 = u32::from_be_bytes(*b"lgit");
const OPEN_APPLICATION: u32 = u32::from_be_bytes(*b"oapp");

/// Whether this launch is the system opening the app at login. Read while the launch's
/// "open application" event is the current one (the app finishing launching: setup).
pub fn launched_at_login() -> bool {
    let manager = NSAppleEventManager::sharedAppleEventManager();
    let Some(event) = manager.currentAppleEvent() else {
        tracing::debug!("no Apple event at launch");
        return false;
    };
    // (Called directly: objc2-foundation has these only with its Core Services feature.)
    // SAFETY: `eventID` and `paramDescriptorForKeyword:` are NSAppleEventDescriptor methods
    // taking and returning these types (an AEEventID and an AEKeyword are four-char codes).
    let id: u32 = unsafe { msg_send![&*event, eventID] };
    let prop: Option<Retained<NSAppleEventDescriptor>> = unsafe { msg_send![&*event, paramDescriptorForKeyword: KEY_AE_PROP_DATA] };
    let at_login = prop.is_some_and(|d| d.enumCodeValue() == LAUNCHED_AS_LOGIN_ITEM);
    tracing::info!(open_app = id == OPEN_APPLICATION, at_login, "launch event");
    id == OPEN_APPLICATION && at_login
}

/// The launch agent the autostart plugin wrote before (`~/Library/LaunchAgents/Email.plist`):
/// removed, and the app a login item in its place if it was set to start at login.
pub fn replace_old_launch_agent() {
    let Some(home) = std::env::var_os("HOME") else { return };
    let path = std::path::Path::new(&home).join("Library/LaunchAgents/Email.plist");
    let Ok(text) = std::fs::read_to_string(&path) else { return };
    // Only ours: it starts this app's program at login.
    if !text.contains("<string>Email</string>") || !text.contains("--at-login") {
        return;
    }
    match std::fs::remove_file(&path) {
        Ok(()) => tracing::info!("old launch agent removed"),
        Err(e) => return tracing::warn!("removing the old launch agent: {e}"),
    }
    if let Err(e) = set(true) {
        tracing::warn!("{e}");
    }
}
