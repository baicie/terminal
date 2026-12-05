//! Windows Credential Manager adapter and its platform-independent chunking core.
//!
//! A generic credential blob is capped at `CRED_MAX_CREDENTIAL_BLOB_SIZE` (2,560
//! bytes). A private key can exceed that, so values are stored as:
//!
//! - `base` — a JSON manifest naming a random prefix, part count, total bytes and
//!   the previous prefix whose chunks may need cleanup;
//! - `base:part:<prefix>:<index>` — the UTF-8 bytes, split at a fixed size.
//!
//! Chunks are written first and the manifest last. Until the manifest write
//! succeeds, the previous manifest still points at the previous chunks; a failed
//! attempt deletes only the chunks it wrote. This is what makes an overwrite
//! crash-safe with the Credential Manager's single-item API.

#![cfg_attr(not(windows), allow(dead_code))]

use std::collections::HashMap;
use std::sync::Mutex;

use async_trait::async_trait;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::credential_migration::{MigrationSecretProvider, SecretValue};
use crate::credential_ref::CredentialResourceType;

pub const WINDOWS_CREDENTIAL_MANAGER: &str = "windows-credential-manager";
#[allow(dead_code)]
pub(crate) const WINDOWS_CREDENTIAL_SERVICE: &str = "com.baicie.termius.credentials";

/// Below the 2,560-byte platform cap, leaving room for the manifest's own bytes
/// and the fact that Windows counts the blob in bytes, not UTF-16 units.
pub const WINDOWS_CHUNK_BYTES: usize = 2_048;
pub const WINDOWS_MAX_PARTS: u32 = 512;
pub const WINDOWS_MAX_TOTAL_BYTES: u64 = 1024 * 1024;
const MAX_TARGET_NAME_BYTES: usize = 32_767;
const MANIFEST_FORMAT_VERSION: u32 = 2;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub(crate) struct WindowsProviderStatus {
    pub provider: &'static str,
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

/// The native credential operation the Windows backend performs.
///
/// Kept behind a trait so the chunk/manifest rules — the part that is easy to get
/// wrong — are exercised on every platform, including this macOS development host.
pub(crate) trait NativeCredentialStore: Send + Sync {
    fn write(&self, target: &str, blob: &[u8]) -> Result<(), String>;
    fn read(&self, target: &str) -> Result<Option<Vec<u8>>, String>;
    fn delete(&self, target: &str) -> Result<(), String>;
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChunkedManifest {
    format_version: u32,
    parts: u32,
    total_bytes: u64,
    prefix: String,
    #[serde(default)]
    previous_prefix: Option<String>,
    #[serde(default)]
    previous_parts: Option<u32>,
}

pub(crate) struct WindowsCredentialProvider<S: NativeCredentialStore> {
    service: String,
    profile_id: String,
    reservations: Mutex<HashMap<String, String>>,
    store: S,
}

impl<S: NativeCredentialStore> WindowsCredentialProvider<S> {
    pub fn new(
        service: impl Into<String>,
        profile_id: impl Into<String>,
        store: S,
    ) -> Result<Self, String> {
        let service = service.into();
        if service.is_empty() {
            return Err("the Credential Manager service must not be empty".into());
        }
        let profile_id = normalize_profile_id(&profile_id.into())?;
        Ok(Self {
            service,
            profile_id,
            reservations: Mutex::new(HashMap::new()),
            store,
        })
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

    fn base_target(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
    ) -> Result<String, String> {
        if resource_id.is_empty() || resource_id.len() > 1_024 {
            return Err("the credential resource id is empty or too long".into());
        }
        let identity = serde_json::json!({
            "kind": kind,
            "profileId": self.profile_id,
            "resourceId": resource_id,
            "resourceType": resource_type.as_str(),
            "version": version,
        })
        .to_string();
        let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(identity);
        let target = format!("{}:{}", self.service, encoded);
        if target.len() > MAX_TARGET_NAME_BYTES {
            return Err("the Credential Manager target name is too long".into());
        }
        Ok(target)
    }

    fn chunk_target(base: &str, prefix: &str, index: u32) -> String {
        format!("{base}:part:{prefix}:{index}")
    }

    fn read_manifest(&self, base: &str) -> Result<Option<ChunkedManifest>, String> {
        let Some(bytes) = self.store.read(base)? else {
            return Ok(None);
        };
        let manifest: ChunkedManifest = serde_json::from_slice(&bytes)
            .map_err(|_| "the Credential Manager manifest is not valid JSON".to_string())?;
        if manifest.format_version != MANIFEST_FORMAT_VERSION {
            return Err(format!(
                "unsupported Credential Manager manifest format {}",
                manifest.format_version
            ));
        }
        if manifest.parts == 0
            || manifest.parts > WINDOWS_MAX_PARTS
            || manifest.total_bytes > WINDOWS_MAX_TOTAL_BYTES
        {
            return Err("the Credential Manager manifest has invalid bounds".into());
        }
        if manifest
            .previous_parts
            .is_some_and(|parts| parts > WINDOWS_MAX_PARTS)
        {
            return Err("the Credential Manager manifest has invalid cleanup bounds".into());
        }
        Ok(Some(manifest))
    }

    fn read_value(
        &self,
        base: &str,
        manifest: &ChunkedManifest,
    ) -> Result<Option<SecretValue>, String> {
        let mut bytes = Vec::with_capacity(manifest.total_bytes as usize);
        for index in 0..manifest.parts {
            let target = Self::chunk_target(base, &manifest.prefix, index);
            let Some(chunk) = self.store.read(&target)? else {
                return Err(format!(
                    "the Credential Manager chunk {index} of {} is missing",
                    manifest.parts
                ));
            };
            bytes.extend_from_slice(&chunk);
            if bytes.len() as u64 > WINDOWS_MAX_TOTAL_BYTES {
                return Err("the Credential Manager value exceeds the size limit".into());
            }
        }
        if bytes.len() as u64 != manifest.total_bytes {
            return Err(format!(
                "the Credential Manager value has {} bytes, expected {}",
                bytes.len(),
                manifest.total_bytes
            ));
        }
        let text = String::from_utf8(bytes)
            .map_err(|_| "the Credential Manager value is not valid UTF-8".to_string())?;
        Ok(Some(Zeroizing::new(text)))
    }
}

fn normalize_profile_id(raw: &str) -> Result<String, String> {
    uuid::Uuid::parse_str(raw)
        .map(|id| id.to_string())
        .map_err(|_| "the local profile id is not a valid UUID".to_string())
}

#[async_trait]
impl<S: NativeCredentialStore + 'static> MigrationSecretProvider for WindowsCredentialProvider<S> {
    fn provider_id(&self) -> &str {
        WINDOWS_CREDENTIAL_MANAGER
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
            .map_err(|_| "the Credential Manager reservation lock is poisoned".to_string())?;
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
        if !Self::kind_allowed(resource_type, kind) {
            return Err("the Credential Manager entry kind is not valid for this resource".into());
        }
        let base = self.base_target(resource_type, resource_id, version, kind)?;
        let manifest = self.read_manifest(&base)?;
        match manifest {
            Some(manifest) => self.read_value(&base, &manifest),
            None => Ok(None),
        }
    }

    async fn write(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
        value: &SecretValue,
    ) -> Result<(), String> {
        if !Self::kind_allowed(resource_type, kind) {
            return Err("the Credential Manager entry kind is not valid for this resource".into());
        }
        let bytes = value.as_bytes();
        if bytes.len() as u64 > WINDOWS_MAX_TOTAL_BYTES {
            return Err("the Credential Manager value exceeds the size limit".into());
        }
        let base = self.base_target(resource_type, resource_id, version, kind)?;
        let previous = self.read_manifest(&base).ok().flatten();
        let previous_prefix = previous.as_ref().map(|manifest| manifest.prefix.clone());
        let previous_parts = previous.as_ref().map(|manifest| manifest.parts);
        let parts = bytes.len().div_ceil(WINDOWS_CHUNK_BYTES).max(1) as u32;
        if parts > WINDOWS_MAX_PARTS {
            return Err("the Credential Manager value needs too many chunks".into());
        }
        let prefix = uuid::Uuid::new_v4().simple().to_string();
        let mut written: Vec<String> = Vec::new();

        for index in 0..parts {
            let start = index as usize * WINDOWS_CHUNK_BYTES;
            let end = (start + WINDOWS_CHUNK_BYTES).min(bytes.len());
            let target = Self::chunk_target(&base, &prefix, index);
            match self.store.write(&target, &bytes[start..end]) {
                Ok(()) => written.push(target),
                Err(error) => {
                    for target in written {
                        let _ = self.store.delete(&target);
                    }
                    return Err(error);
                }
            }
        }

        let manifest = ChunkedManifest {
            format_version: MANIFEST_FORMAT_VERSION,
            parts,
            total_bytes: bytes.len() as u64,
            prefix: prefix.clone(),
            previous_prefix: previous_prefix.clone(),
            previous_parts,
        };
        let manifest_bytes = serde_json::to_vec(&manifest).map_err(|error| {
            format!("could not encode the Credential Manager manifest: {error}")
        })?;
        if let Err(error) = self.store.write(&base, &manifest_bytes) {
            for target in written {
                let _ = self.store.delete(&target);
            }
            return Err(error);
        }

        if let (Some(old_prefix), Some(old_parts)) = (previous_prefix, previous_parts) {
            if old_prefix != prefix {
                for index in 0..old_parts {
                    let target = Self::chunk_target(&base, &old_prefix, index);
                    // Stop at the first missing part. A full scan would be 512
                    // failed system calls on every overwrite; the old manifest's
                    // part count is not needed for correctness because extra
                    // targets simply do not exist.
                    if self.store.delete(&target).is_err() {
                        break;
                    }
                }
            }
        }
        Ok(())
    }

    async fn remove(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
    ) -> Result<(), String> {
        if !Self::kind_allowed(resource_type, kind) {
            return Err("the Credential Manager entry kind is not valid for this resource".into());
        }
        let base = self.base_target(resource_type, resource_id, version, kind)?;
        let Some(manifest) = self.read_manifest(&base)? else {
            return Ok(());
        };
        let current_prefix = manifest.prefix;
        let current_parts = manifest.parts;
        let mut prefixes = vec![(current_prefix.clone(), current_parts)];
        if let Some(previous) = manifest.previous_prefix {
            if previous != current_prefix {
                prefixes.push((previous, manifest.previous_parts.unwrap_or(current_parts)));
            }
        }
        for (prefix, parts) in prefixes {
            for index in 0..parts {
                self.store
                    .delete(&Self::chunk_target(&base, &prefix, index))?;
            }
        }
        self.store.delete(&base)
    }
}

#[cfg(windows)]
mod wincred {
    use super::*;
    use std::ffi::c_void;
    use windows_sys::Win32::Foundation::{
        GetLastError, ERROR_ACCESS_DENIED, ERROR_NOT_FOUND, FILETIME,
    };
    use windows_sys::Win32::Security::Credentials::{
        CredDeleteW, CredFree, CredGetSessionTypes, CredReadW, CredWriteW, CREDENTIALW,
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
    };

    pub struct WinCredStore;

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn error(code: u32) -> String {
        format!("Windows Credential Manager returned error {code}")
    }

    impl NativeCredentialStore for WinCredStore {
        fn write(&self, target: &str, blob: &[u8]) -> Result<(), String> {
            if blob.len() > 2_560 {
                return Err("the Credential Manager blob exceeds the platform limit".into());
            }
            let mut target = wide(target);
            let mut blob = blob.to_vec();
            let mut credential: CREDENTIALW = unsafe { std::mem::zeroed() };
            credential.Type = CRED_TYPE_GENERIC;
            credential.TargetName = target.as_mut_ptr();
            credential.CredentialBlobSize = blob.len() as u32;
            credential.CredentialBlob = blob.as_mut_ptr();
            credential.Persist = CRED_PERSIST_LOCAL_MACHINE;
            let written = unsafe { CredWriteW(&credential, 0) };
            if written == 0 {
                return Err(error(unsafe { GetLastError() }));
            }
            Ok(())
        }

        fn read(&self, target: &str) -> Result<Option<Vec<u8>>, String> {
            let target = wide(target);
            let mut credential: *mut CREDENTIALW = std::ptr::null_mut();
            let read = unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut credential) };
            if read == 0 {
                let code = unsafe { GetLastError() };
                if code == ERROR_NOT_FOUND {
                    return Ok(None);
                }
                return Err(error(code));
            }
            if credential.is_null() {
                return Ok(None);
            }
            let result = unsafe {
                let size = (*credential).CredentialBlobSize as usize;
                let pointer = (*credential).CredentialBlob;
                if size == 0 {
                    Vec::new()
                } else if pointer.is_null() {
                    CredFree(credential.cast::<c_void>());
                    return Err("the Credential Manager returned a null blob".into());
                } else {
                    std::slice::from_raw_parts(pointer, size).to_vec()
                }
            };
            unsafe { CredFree(credential.cast::<c_void>()) };
            Ok(Some(result))
        }

        fn delete(&self, target: &str) -> Result<(), String> {
            let target = wide(target);
            let deleted = unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) };
            if deleted == 0 {
                let code = unsafe { GetLastError() };
                if code == ERROR_NOT_FOUND {
                    return Ok(());
                }
                return Err(error(code));
            }
            Ok(())
        }
    }

    fn status() -> WindowsProviderStatus {
        let mut max_persist = 0u32;
        let ok = unsafe { CredGetSessionTypes(1, &mut max_persist) };
        if ok == 0 {
            let code = unsafe { GetLastError() };
            let state = if code == ERROR_ACCESS_DENIED {
                "denied"
            } else {
                "unavailable"
            };
            return WindowsProviderStatus {
                provider: WINDOWS_CREDENTIAL_MANAGER,
                state,
                detail: Some(error(code)),
            };
        }
        if max_persist < CRED_PERSIST_LOCAL_MACHINE {
            return WindowsProviderStatus {
                provider: WINDOWS_CREDENTIAL_MANAGER,
                state: "unavailable",
                detail: Some("this session cannot persist credentials on this machine".into()),
            };
        }
        WindowsProviderStatus {
            provider: WINDOWS_CREDENTIAL_MANAGER,
            state: "available",
            detail: None,
        }
    }

    pub fn provider(profile_id: &str) -> Result<WindowsCredentialProvider<WinCredStore>, String> {
        WindowsCredentialProvider::new(WINDOWS_CREDENTIAL_SERVICE, profile_id, WinCredStore)
    }

    pub fn statuses() -> Vec<WindowsProviderStatus> {
        vec![status()]
    }
}

#[cfg(windows)]
pub(crate) use wincred::{provider as platform_provider, statuses as platform_statuses};

#[cfg(not(windows))]
#[allow(dead_code)]
pub(crate) fn platform_statuses() -> Vec<WindowsProviderStatus> {
    vec![WindowsProviderStatus {
        provider: WINDOWS_CREDENTIAL_MANAGER,
        state: "unsupported",
        detail: Some("Windows Credential Manager is only available on Windows".into()),
    }]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[derive(Default)]
    struct MemoryStore {
        values: Mutex<HashMap<String, Vec<u8>>>,
        writes: Mutex<Vec<String>>,
        fail_write_after: Mutex<Option<usize>>,
        fail_delete: Mutex<bool>,
    }

    impl MemoryStore {
        fn entries(&self) -> HashMap<String, Vec<u8>> {
            self.values.lock().unwrap().clone()
        }
    }

    impl NativeCredentialStore for MemoryStore {
        fn write(&self, target: &str, blob: &[u8]) -> Result<(), String> {
            let mut remaining = self.fail_write_after.lock().unwrap();
            if let Some(limit) = *remaining {
                if limit == 0 {
                    return Err("injected write failure".into());
                }
                *remaining = Some(limit - 1);
            }
            self.writes.lock().unwrap().push(target.to_string());
            self.values
                .lock()
                .unwrap()
                .insert(target.to_string(), blob.to_vec());
            Ok(())
        }

        fn read(&self, target: &str) -> Result<Option<Vec<u8>>, String> {
            Ok(self.values.lock().unwrap().get(target).cloned())
        }

        fn delete(&self, target: &str) -> Result<(), String> {
            if *self.fail_delete.lock().unwrap() {
                return Err("injected delete failure".into());
            }
            self.values.lock().unwrap().remove(target);
            Ok(())
        }
    }

    fn provider() -> WindowsCredentialProvider<MemoryStore> {
        WindowsCredentialProvider::new(
            "com.baicie.termius.test.credentials",
            "b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10",
            MemoryStore::default(),
        )
        .expect("provider")
    }

    #[tokio::test]
    async fn single_and_multi_chunk_values_round_trip_as_utf8() {
        let provider = provider();
        for value in [
            "short".to_string(),
            "汉".repeat(3_000),
            format!("key\n{}", "a".repeat(9_000)),
        ] {
            let secret = Zeroizing::new(value.clone());
            provider
                .write(
                    CredentialResourceType::Host,
                    "host-1",
                    1,
                    "password",
                    &secret,
                )
                .await
                .expect("write");
            let read = provider
                .read(CredentialResourceType::Host, "host-1", 1, "password")
                .await
                .expect("read")
                .expect("present");
            assert_eq!(*read, value);
        }
    }

    #[tokio::test]
    async fn manifest_is_written_last_and_failed_chunks_are_removed() {
        let mut provider = provider();
        let value = Zeroizing::new("x".repeat(WINDOWS_CHUNK_BYTES * 3));
        provider.store.fail_write_after = Mutex::new(Some(2));
        let error = provider
            .write(
                CredentialResourceType::SshKey,
                "key-1",
                2,
                "privateKey",
                &value,
            )
            .await
            .expect_err("third write fails");
        assert!(error.contains("injected"));
        assert!(provider.store.values.lock().unwrap().is_empty());
        assert!(provider.store.writes.lock().unwrap().len() >= 2);

        provider.store.fail_write_after = Mutex::new(None);
        provider
            .write(
                CredentialResourceType::SshKey,
                "key-1",
                2,
                "privateKey",
                &value,
            )
            .await
            .expect("write succeeds");
        let writes = provider.store.writes.lock().unwrap().clone();
        assert!(
            writes
                .last()
                .unwrap()
                .contains("com.baicie.termius.test.credentials:"),
            "manifest must be the last write"
        );
        assert!(!writes.last().unwrap().contains(":part:"));
    }

    #[tokio::test]
    async fn a_failed_overwrite_keeps_the_old_value_readable() {
        let mut provider = provider();
        let old = Zeroizing::new("old-value".to_string());
        provider
            .write(CredentialResourceType::Host, "host-1", 1, "password", &old)
            .await
            .expect("old write");

        let new = Zeroizing::new("new-value".to_string());
        provider.store.fail_write_after = Mutex::new(Some(0));
        provider
            .write(CredentialResourceType::Host, "host-1", 1, "password", &new)
            .await
            .expect_err("new manifest fails");
        let read = provider
            .read(CredentialResourceType::Host, "host-1", 1, "password")
            .await
            .expect("read")
            .expect("old value survives");
        assert_eq!(*read, "old-value");
    }

    #[tokio::test]
    async fn missing_or_corrupt_chunks_are_errors_not_empty_values() {
        let provider = provider();
        let value = Zeroizing::new("y".repeat(WINDOWS_CHUNK_BYTES * 2));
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
        let entries = provider.store.entries();
        let chunk = entries
            .keys()
            .find(|target| target.contains(":part:"))
            .expect("chunk");
        provider.store.values.lock().unwrap().remove(chunk);
        let error = provider
            .read(CredentialResourceType::Host, "host-1", 1, "password")
            .await
            .expect_err("missing chunk");
        assert!(error.contains("missing"));
    }

    #[tokio::test]
    async fn remove_deletes_manifest_and_chunks() {
        let provider = provider();
        let value = Zeroizing::new("z".repeat(WINDOWS_CHUNK_BYTES + 10));
        provider
            .write(
                CredentialResourceType::Host,
                "host-1",
                5,
                "password",
                &value,
            )
            .await
            .expect("write");
        assert!(!provider.store.entries().is_empty());
        provider
            .remove(CredentialResourceType::Host, "host-1", 5, "password")
            .await
            .expect("remove");
        assert!(provider.store.entries().is_empty());
        assert!(provider
            .read(CredentialResourceType::Host, "host-1", 5, "password")
            .await
            .expect("read")
            .is_none());
    }

    #[tokio::test]
    async fn invalid_resource_ids_and_kinds_are_refused() {
        let provider = provider();
        assert!(provider
            .base_target(CredentialResourceType::Host, "", 1, "password")
            .is_err());
        let value = Zeroizing::new("x".to_string());
        assert!(provider
            .write(
                CredentialResourceType::Model,
                "m-1",
                1,
                "privateKey",
                &value
            )
            .await
            .is_err());
    }

    #[tokio::test]
    async fn one_operation_owns_a_target_generation() {
        let provider = provider();
        assert!(provider
            .reserve_version(CredentialResourceType::Host, "host-1", 7, "op-1")
            .await
            .expect("reserve"));
        assert!(provider
            .reserve_version(CredentialResourceType::Host, "host-1", 7, "op-1")
            .await
            .expect("same owner"));
        assert!(!provider
            .reserve_version(CredentialResourceType::Host, "host-1", 7, "op-2")
            .await
            .expect("different owner refused"));
    }
}
