//! OS credential-provider status and the macOS Keychain adapter.
//!
//! macOS uses `security-framework` (already in the dependency graph) rather than the
//! `security` CLI: the CLI takes the secret as a process argument, where every local
//! process can read it from `ps`. The renderer never receives a native item handle or
//! a secret from this module; it can only ask for a provider status.

use serde::Serialize;

/// Fixed service name for every generic password this app writes.
#[allow(dead_code)]
pub const SYSTEM_KEYCHAIN_SERVICE: &str = "com.baicie.termius.credentials";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialProviderStatus {
    pub provider: &'static str,
    /// `available | locked | denied | unavailable | unsupported`.
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

/// Read-only status for the providers this platform can expose.
///
/// This never creates, updates or deletes a keychain entry, and it never triggers an
/// unlock prompt. A missing item is the normal "available" answer.
#[tauri::command]
pub async fn credential_provider_status() -> Vec<CredentialProviderStatus> {
    #[cfg(target_os = "linux")]
    {
        return crate::credential_secret_service::platform_statuses()
            .await
            .into_iter()
            .map(|status| CredentialProviderStatus {
                provider: status.provider,
                state: status.state,
                detail: status.detail,
            })
            .collect();
    }
    #[cfg(not(target_os = "linux"))]
    {
        match tokio::task::spawn_blocking(platform_status).await {
            Ok(statuses) => statuses,
            Err(error) => vec![CredentialProviderStatus {
                provider: if cfg!(target_os = "macos") {
                    "system-keychain"
                } else if cfg!(windows) {
                    "windows-credential-manager"
                } else {
                    "secret-service"
                },
                state: "unavailable",
                detail: Some(format!("the credential provider probe failed: {error}")),
            }],
        }
    }
}

/// The local data-profile UUID used in OS-backed credential keys.
///
/// It is generated once and stored beside the database. Corrupt content is reported,
/// never silently replaced: replacing it would orphan every OS credential the user
/// already saved.
#[tauri::command]
pub fn credential_local_profile_id<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<String, String> {
    local_profile_id(&app)
}

pub fn local_profile_id<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<String, String> {
    let directory = crate::db_recovery::config_root(app)?;
    profile_id_in_directory(&directory)
}

fn profile_id_in_directory(directory: &std::path::Path) -> Result<String, String> {
    use std::io::Write as _;

    std::fs::create_dir_all(directory)
        .map_err(|error| format!("could not create the app config directory: {error}"))?;
    let path = directory.join("local-profile-id");

    match std::fs::read_to_string(&path) {
        Ok(raw) => return normalize_profile_id(raw.trim()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            return Err(format!("could not read the local profile id: {error}"));
        }
    }

    let generated = uuid::Uuid::new_v4().to_string();
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    match options.open(&path) {
        Ok(mut file) => {
            file.write_all(generated.as_bytes())
                .and_then(|_| file.sync_all())
                .map_err(|error| format!("could not write the local profile id: {error}"))?;
            Ok(generated)
        }
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            let raw = std::fs::read_to_string(&path)
                .map_err(|error| format!("could not read the local profile id: {error}"))?;
            normalize_profile_id(raw.trim())
        }
        Err(error) => Err(format!("could not create the local profile id: {error}")),
    }
}

fn normalize_profile_id(raw: &str) -> Result<String, String> {
    uuid::Uuid::parse_str(raw)
        .map(|id| id.to_string())
        .map_err(|_| "the local profile id is not a valid UUID".to_string())
}

#[cfg(test)]
mod profile_tests {
    use super::*;

    #[test]
    fn the_profile_id_is_created_once_and_survives_a_restart() {
        let directory =
            std::env::temp_dir().join(format!("terminal-profile-id-{}", uuid::Uuid::new_v4()));
        let first = profile_id_in_directory(&directory).expect("first");
        let second = profile_id_in_directory(&directory).expect("second read");
        assert_eq!(first, second);
        assert!(uuid::Uuid::parse_str(&first).is_ok());
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn a_corrupt_profile_id_is_reported_not_silently_replaced() {
        let directory =
            std::env::temp_dir().join(format!("terminal-profile-id-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).expect("directory");
        let path = directory.join("local-profile-id");
        std::fs::write(&path, "not-a-uuid").expect("write");
        let result = profile_id_in_directory(&directory);
        assert!(result.is_err());
        assert_eq!(
            std::fs::read_to_string(&path).expect("preserved"),
            "not-a-uuid",
            "a corrupt id must not be overwritten"
        );
        let _ = std::fs::remove_dir_all(&directory);
    }
}

#[cfg(target_os = "macos")]
fn platform_status() -> Vec<CredentialProviderStatus> {
    macos::statuses()
}

#[cfg(windows)]
fn platform_status() -> Vec<CredentialProviderStatus> {
    crate::credential_windows::platform_statuses()
        .into_iter()
        .map(|status| CredentialProviderStatus {
            provider: status.provider,
            state: status.state,
            detail: status.detail,
        })
        .collect()
}

#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
fn platform_status() -> Vec<CredentialProviderStatus> {
    vec![CredentialProviderStatus {
        provider: "system-keychain",
        state: "unsupported",
        detail: Some("macOS Keychain is only available on macOS".into()),
    }]
}

#[cfg(target_os = "macos")]
#[allow(unused_imports)]
pub use macos::MacOsKeychainProvider;

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use async_trait::async_trait;
    use security_framework::base::Error as SecurityError;
    use security_framework::passwords::{
        delete_generic_password_options, generic_password, set_generic_password_options,
        PasswordOptions,
    };
    use zeroize::Zeroizing;

    use crate::credential_migration::{MigrationSecretProvider, SecretValue};
    use crate::credential_ref::CredentialResourceType;
    #[cfg(test)]
    use core_foundation::array::CFArray;
    #[cfg(test)]
    use core_foundation::base::{CFType, TCFType};
    #[cfg(test)]
    use core_foundation::string::CFString;
    use core_foundation_sys::base::OSStatus;
    #[cfg(test)]
    use security_framework::os::macos::keychain::{CreateOptions, SecKeychain};
    use security_framework_sys::base::SecKeychainRef;
    #[cfg(test)]
    use security_framework_sys::item::{kSecMatchSearchList, kSecUseKeychain};
    use security_framework_sys::keychain::SecKeychainCopyDefault;
    use std::collections::HashMap;
    use std::os::raw::c_void;
    use std::sync::Mutex;

    const ERR_SEC_NOT_AVAILABLE: i32 = -25291;
    const ERR_SEC_AUTH_FAILED: i32 = -25293;
    const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;
    const ERR_SEC_INTERACTION_NOT_ALLOWED: i32 = -25308;
    const ERR_SEC_USER_CANCELED: i32 = -128;

    const KEYCHAIN_UNLOCKED: u32 = 1;
    const KEYCHAIN_READABLE: u32 = 2;
    const KEYCHAIN_WRITABLE: u32 = 4;

    #[link(name = "Security", kind = "framework")]
    extern "C" {
        fn SecKeychainGetStatus(keychain: SecKeychainRef, status: *mut u32) -> OSStatus;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(value: *const c_void);
    }

    fn security_code(error: &SecurityError) -> i32 {
        error.code()
    }

    fn problem_state(code: i32) -> &'static str {
        match code {
            ERR_SEC_USER_CANCELED | ERR_SEC_INTERACTION_NOT_ALLOWED => "locked",
            ERR_SEC_AUTH_FAILED => "denied",
            ERR_SEC_NOT_AVAILABLE => "unavailable",
            _ => "unavailable",
        }
    }

    fn problem_detail(code: i32) -> String {
        format!("The macOS Keychain returned error {code}.")
    }

    fn kind_allowed(resource_type: CredentialResourceType, kind: &str) -> bool {
        match resource_type {
            CredentialResourceType::Host => {
                matches!(kind, "password" | "privateKey" | "passphrase")
            }
            CredentialResourceType::SshKey => matches!(kind, "privateKey" | "passphrase"),
            CredentialResourceType::Model => kind == "password",
        }
    }

    /// A generic-password adapter over the user's login keychain.
    pub struct MacOsKeychainProvider {
        service: String,
        profile_id: String,
        reservations: Mutex<HashMap<String, String>>,
        #[cfg(test)]
        test_keychain: Option<std::sync::Arc<SecKeychain>>,
    }

    impl MacOsKeychainProvider {
        pub fn new(
            service: impl Into<String>,
            profile_id: impl Into<String>,
        ) -> Result<Self, String> {
            let service = service.into();
            if service.is_empty() {
                return Err("the keychain service must not be empty".into());
            }
            let profile_id = normalize_profile_id(&profile_id.into())?;
            Ok(Self {
                service,
                profile_id,
                reservations: Mutex::new(HashMap::new()),
                #[cfg(test)]
                test_keychain: None,
            })
        }

        #[cfg(test)]
        fn with_test_keychain(mut self, keychain: SecKeychain) -> Self {
            self.test_keychain = Some(std::sync::Arc::new(keychain));
            self
        }

        /// Stable, non-secret account used as the second half of the native key.
        fn account(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            version: u64,
            kind: &str,
        ) -> String {
            serde_json::json!({
                "kind": kind,
                "profileId": self.profile_id,
                "resourceId": resource_id,
                "resourceType": resource_type.as_str(),
                "version": version,
            })
            .to_string()
        }
    }

    #[async_trait]
    impl MigrationSecretProvider for MacOsKeychainProvider {
        fn provider_id(&self) -> &str {
            "system-keychain"
        }

        fn local_profile_id(&self) -> Option<&str> {
            Some(&self.profile_id)
        }

        async fn reserve_version(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            version: u64,
            operation_id: &str,
        ) -> Result<bool, String> {
            let key = format!("{}:{}:{}", resource_type.as_str(), resource_id, version);
            let mut reservations = self
                .reservations
                .lock()
                .map_err(|_| "the keychain reservation lock is poisoned".to_string())?;
            match reservations.get(&key) {
                Some(owner) => Ok(owner == operation_id),
                None => {
                    reservations.insert(key, operation_id.to_string());
                    Ok(true)
                }
            }
        }

        async fn read(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            version: u64,
            kind: &str,
        ) -> Result<Option<SecretValue>, String> {
            if !kind_allowed(resource_type, kind) {
                return Err("the keychain entry kind is not valid for this resource".into());
            }
            let account = self.account(resource_type, resource_id, version, kind);
            let service = self.service.clone();
            #[cfg(test)]
            let test_keychain = self.test_keychain.clone();
            tokio::task::spawn_blocking(move || {
                let mut options = PasswordOptions::new_generic_password(&service, &account);
                options.set_access_synchronized(Some(false));
                #[cfg(test)]
                if let Some(keychain) = &test_keychain {
                    push_test_keychain(&mut options, keychain, true);
                }
                match generic_password(options) {
                    Ok(bytes) => String::from_utf8(bytes)
                        .map(|value| Some(Zeroizing::new(value)))
                        .map_err(|_| "the keychain entry is not valid UTF-8".to_string()),
                    Err(error) if security_code(&error) == ERR_SEC_ITEM_NOT_FOUND => Ok(None),
                    Err(error) => Err(problem_detail(security_code(&error))),
                }
            })
            .await
            .map_err(|error| format!("the keychain read task failed: {error}"))?
        }

        async fn write(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            version: u64,
            kind: &str,
            value: &SecretValue,
        ) -> Result<(), String> {
            if !kind_allowed(resource_type, kind) {
                return Err("the keychain entry kind is not valid for this resource".into());
            }
            let account = self.account(resource_type, resource_id, version, kind);
            let service = self.service.clone();
            let value = Zeroizing::new(value.to_string());
            #[cfg(test)]
            let test_keychain = self.test_keychain.clone();
            tokio::task::spawn_blocking(move || {
                let mut options = PasswordOptions::new_generic_password(&service, &account);
                options.set_access_synchronized(Some(false));
                #[cfg(test)]
                if let Some(keychain) = &test_keychain {
                    push_test_keychain(&mut options, keychain, false);
                }
                set_generic_password_options(value.as_bytes(), options)
                    .map_err(|error| problem_detail(security_code(&error)))
            })
            .await
            .map_err(|error| format!("the keychain write task failed: {error}"))?
        }

        async fn remove(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            version: u64,
            kind: &str,
        ) -> Result<(), String> {
            if !kind_allowed(resource_type, kind) {
                return Err("the keychain entry kind is not valid for this resource".into());
            }
            let account = self.account(resource_type, resource_id, version, kind);
            let service = self.service.clone();
            #[cfg(test)]
            let test_keychain = self.test_keychain.clone();
            tokio::task::spawn_blocking(move || {
                let mut options = PasswordOptions::new_generic_password(&service, &account);
                options.set_access_synchronized(Some(false));
                #[cfg(test)]
                if let Some(keychain) = &test_keychain {
                    push_test_keychain(&mut options, keychain, true);
                }
                match delete_generic_password_options(options) {
                    Ok(()) => Ok(()),
                    Err(error) if security_code(&error) == ERR_SEC_ITEM_NOT_FOUND => Ok(()),
                    Err(error) => Err(problem_detail(security_code(&error))),
                }
            })
            .await
            .map_err(|error| format!("the keychain remove task failed: {error}"))?
        }
    }

    #[cfg(test)]
    #[allow(deprecated)]
    fn push_test_keychain(options: &mut PasswordOptions, keychain: &SecKeychain, search: bool) {
        unsafe {
            options.query.push((
                CFString::wrap_under_get_rule(kSecUseKeychain),
                CFType::wrap_under_get_rule(keychain.as_concrete_TypeRef().cast()),
            ));
            if search {
                let list = CFArray::from_CFTypes(&[keychain.as_CFType()]);
                options.query.push((
                    CFString::wrap_under_get_rule(kSecMatchSearchList),
                    list.as_CFType(),
                ));
            }
        }
    }

    pub(super) fn statuses() -> Vec<CredentialProviderStatus> {
        let mut keychain: SecKeychainRef = std::ptr::null_mut();
        let copy_status = unsafe { SecKeychainCopyDefault(&mut keychain) };
        if copy_status != 0 || keychain.is_null() {
            return vec![CredentialProviderStatus {
                provider: "system-keychain",
                state: "unavailable",
                detail: Some(format!(
                    "The default keychain could not be opened (error {copy_status})."
                )),
            }];
        }
        let mut flags = 0u32;
        let status = unsafe { SecKeychainGetStatus(keychain, &mut flags) };
        unsafe { CFRelease(keychain.cast()) };
        if status != 0 {
            return vec![CredentialProviderStatus {
                provider: "system-keychain",
                state: problem_state(status),
                detail: Some(problem_detail(status)),
            }];
        }
        let (state, detail) = if flags & KEYCHAIN_UNLOCKED == 0 {
            ("locked", Some("The login keychain is locked.".into()))
        } else if flags & KEYCHAIN_READABLE == 0 {
            ("denied", Some("The login keychain is not readable.".into()))
        } else if flags & KEYCHAIN_WRITABLE == 0 {
            (
                "unavailable",
                Some("The login keychain is read-only.".into()),
            )
        } else {
            ("available", None)
        };
        vec![CredentialProviderStatus {
            provider: "system-keychain",
            state,
            detail,
        }]
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[link(name = "Security", kind = "framework")]
        extern "C" {
            fn SecKeychainLock(keychain: SecKeychainRef) -> OSStatus;
        }

        fn provider() -> MacOsKeychainProvider {
            MacOsKeychainProvider::new(
                "com.baicie.termius.test.credentials",
                "b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10",
            )
            .expect("provider")
        }

        #[test]
        fn account_is_stable_and_contains_no_secret() {
            let provider = provider();
            assert_eq!(
                provider.local_profile_id(),
                Some("b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10")
            );
            let first = provider.account(CredentialResourceType::Host, "host-1", 3, "password");
            let second = provider.account(CredentialResourceType::Host, "host-1", 3, "password");
            assert_eq!(first, second);
            assert!(first.contains("\"profileId\""));
            assert!(first.contains("\"resourceId\":\"host-1\""));
            assert!(!first.to_lowercase().contains("hunter2"));
            assert_ne!(
                first,
                provider.account(CredentialResourceType::Host, "host-1", 4, "password")
            );
        }

        #[test]
        fn invalid_profile_ids_are_refused() {
            assert!(MacOsKeychainProvider::new("service", "not-a-uuid").is_err());
            assert!(
                MacOsKeychainProvider::new("", "b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10").is_err()
            );
        }

        #[test]
        fn status_probe_does_not_create_or_prompt() {
            let statuses = statuses();
            assert_eq!(statuses[0].provider, "system-keychain");
            assert!(matches!(
                statuses[0].state,
                "available" | "locked" | "denied" | "unavailable"
            ));
        }

        #[tokio::test]
        #[ignore = "requires an isolated macOS keychain; set TERMINAL_KEYCHAIN_TEST=1"]
        async fn isolated_roundtrip_when_explicitly_enabled() {
            if std::env::var("TERMINAL_KEYCHAIN_TEST").ok().as_deref() != Some("1") {
                return;
            }
            let directory = std::env::temp_dir()
                .join(format!("terminal-keychain-test-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&directory).expect("test keychain directory");
            let path = directory.join("test.keychain-db");
            let mut create = CreateOptions::new();
            create.password("terminal-keychain-test-password");
            let mut keychain = create.create(&path).expect("create test keychain");
            keychain
                .unlock(Some("terminal-keychain-test-password"))
                .expect("unlock test keychain");
            let _no_ui = SecKeychain::disable_user_interaction()
                .expect("disable keychain UI during the test");
            let service = format!("com.baicie.termius.test.{}", uuid::Uuid::new_v4());
            let make_provider = |keychain: SecKeychain| {
                MacOsKeychainProvider::new(service.clone(), "b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10")
                    .expect("provider")
                    .with_test_keychain(keychain)
            };
            let provider = make_provider(keychain);
            let value = Zeroizing::new("roundtrip-secret".to_string());
            provider
                .write(
                    CredentialResourceType::Host,
                    "host-1",
                    1,
                    "password",
                    &value,
                )
                .await
                .expect("write");
            let read = provider
                .read(CredentialResourceType::Host, "host-1", 1, "password")
                .await
                .expect("read")
                .expect("present");
            assert_eq!(*read, "roundtrip-secret");

            // A fresh provider opening the same keychain file must see the item:
            // this is the persistence half of a restart, without using the user's
            // login keychain.
            let reopened = SecKeychain::open(&path).expect("reopen test keychain");
            let provider_after_reopen = make_provider(reopened);
            assert_eq!(
                *provider_after_reopen
                    .read(CredentialResourceType::Host, "host-1", 1, "password")
                    .await
                    .expect("reopen read")
                    .expect("present after reopen"),
                "roundtrip-secret"
            );

            // Locking the isolated keychain must fail closed rather than return a
            // value or prompt. Unlocking restores the same item.
            let mut locked = SecKeychain::open(&path).expect("open for lock");
            let lock_status = unsafe { SecKeychainLock(locked.as_concrete_TypeRef()) };
            assert_eq!(lock_status, 0, "lock test keychain");
            assert!(
                provider_after_reopen
                    .read(CredentialResourceType::Host, "host-1", 1, "password")
                    .await
                    .is_err(),
                "a locked keychain must not return a usable secret"
            );
            locked
                .unlock(Some("terminal-keychain-test-password"))
                .expect("unlock test keychain after denial");
            let provider_unlocked = make_provider(locked);
            assert_eq!(
                *provider_unlocked
                    .read(CredentialResourceType::Host, "host-1", 1, "password")
                    .await
                    .expect("read after unlock")
                    .expect("present after unlock"),
                "roundtrip-secret"
            );

            provider
                .remove(CredentialResourceType::Host, "host-1", 1, "password")
                .await
                .expect("remove");
            assert!(provider
                .read(CredentialResourceType::Host, "host-1", 1, "password")
                .await
                .expect("read after remove")
                .is_none());
            let _ = std::fs::remove_dir_all(&directory);
        }

        #[tokio::test]
        #[ignore = "child process for the isolated restart test"]
        async fn restart_child_reads_the_same_keychain() {
            if std::env::var("TERMINAL_KEYCHAIN_RESTART_PHASE")
                .ok()
                .as_deref()
                != Some("read")
            {
                return;
            }
            let path =
                std::env::var("TERMINAL_KEYCHAIN_RESTART_PATH").expect("restart keychain path");
            let password = std::env::var("TERMINAL_KEYCHAIN_RESTART_PASSWORD")
                .expect("restart keychain password");
            let service = std::env::var("TERMINAL_KEYCHAIN_RESTART_SERVICE")
                .expect("restart keychain service");
            let mut keychain = SecKeychain::open(&path).expect("open restart keychain");
            keychain
                .unlock(Some(&password))
                .expect("unlock restart keychain");
            let provider =
                MacOsKeychainProvider::new(service, "b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10")
                    .expect("provider")
                    .with_test_keychain(keychain);
            let value = provider
                .read(CredentialResourceType::Host, "host-restart", 1, "password")
                .await
                .expect("child read")
                .expect("present in restarted process");
            assert_eq!(*value, "restart-secret");
        }

        #[tokio::test]
        #[ignore = "requires an isolated macOS keychain; set TERMINAL_KEYCHAIN_TEST=1"]
        async fn isolated_restart_reads_in_a_new_process_when_enabled() {
            if std::env::var("TERMINAL_KEYCHAIN_TEST").ok().as_deref() != Some("1") {
                return;
            }
            let directory = std::env::temp_dir().join(format!(
                "terminal-keychain-restart-{}",
                uuid::Uuid::new_v4()
            ));
            std::fs::create_dir_all(&directory).expect("test keychain directory");
            let path = directory.join("restart.keychain-db");
            let mut create = CreateOptions::new();
            create.password("terminal-keychain-restart-password");
            let mut keychain = create.create(&path).expect("create restart keychain");
            keychain
                .unlock(Some("terminal-keychain-restart-password"))
                .expect("unlock restart keychain");
            let service = format!("com.baicie.termius.restart.{}", uuid::Uuid::new_v4());
            let provider =
                MacOsKeychainProvider::new(service.clone(), "b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10")
                    .expect("provider")
                    .with_test_keychain(keychain);
            let value = Zeroizing::new("restart-secret".to_string());
            provider
                .write(
                    CredentialResourceType::Host,
                    "host-restart",
                    1,
                    "password",
                    &value,
                )
                .await
                .expect("parent write");

            let child = std::process::Command::new(std::env::current_exe().expect("test binary"))
                .args([
                    "credential_keychain::macos::tests::restart_child_reads_the_same_keychain",
                    "--exact",
                    "--ignored",
                    "--test-threads=1",
                ])
                .env("TERMINAL_KEYCHAIN_RESTART_PHASE", "read")
                .env("TERMINAL_KEYCHAIN_RESTART_PATH", &path)
                .env(
                    "TERMINAL_KEYCHAIN_RESTART_PASSWORD",
                    "terminal-keychain-restart-password",
                )
                .env("TERMINAL_KEYCHAIN_RESTART_SERVICE", &service)
                .output()
                .expect("spawn restart child");
            let child_ok = child.status.success();
            let child_output = format!(
                "stdout:\n{}\nstderr:\n{}",
                String::from_utf8_lossy(&child.stdout),
                String::from_utf8_lossy(&child.stderr)
            );

            provider
                .remove(CredentialResourceType::Host, "host-restart", 1, "password")
                .await
                .expect("cleanup restart item");
            let _ = std::fs::remove_dir_all(&directory);
            assert!(child_ok, "restart child failed: {child_output}");
        }
    }
}
