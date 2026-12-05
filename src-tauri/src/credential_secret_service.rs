//! Linux Secret Service adapter.
//!
//! Items live in the login session's default collection and are found only by
//! non-secret attributes (app service, local profile, resource, generation, kind).
//! No object path or native handle is cached: a collection restart is followed by
//! the same attribute query, and a duplicate match is refused rather than picking
//! an arbitrary item.
//!
//! Status probing only connects and asks whether the default collection is locked.
//! It never reads an item, creates one, or starts an unlock prompt. Read/write/delete
//! are explicit user actions; a dismissed prompt is reported as denied.

#![cfg_attr(not(target_os = "linux"), allow(dead_code))]

use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;

use async_trait::async_trait;
use serde::Serialize;
use zeroize::Zeroizing;

use crate::credential_migration::{MigrationSecretProvider, SecretValue};
use crate::credential_ref::CredentialResourceType;

pub const SECRET_SERVICE_PROVIDER: &str = "secret-service";
pub const SECRET_SERVICE_NAMESPACE: &str = "com.baicie.termius.credentials";
const MAX_RESOURCE_ID_BYTES: usize = 1_024;

#[derive(Debug, Serialize)]
pub struct SecretServiceStatus {
    pub provider: &'static str,
    pub state: &'static str,
    pub detail: Option<String>,
}

/// Non-secret attributes that identify one item. `BTreeMap` gives deterministic
/// ordering for tests and diagnostics.
pub type SecretAttributes = BTreeMap<String, String>;

#[async_trait]
pub trait SecretServiceStore: Send + Sync {
    /// All items matching the exact attributes. The caller refuses zero-or-many
    /// only where that matters; returning a vector makes duplicate detection explicit.
    async fn read(&self, attributes: &SecretAttributes) -> Result<Vec<Vec<u8>>, String>;
    async fn write(
        &self,
        attributes: &SecretAttributes,
        label: &str,
        value: &[u8],
    ) -> Result<(), String>;
    async fn delete(&self, attributes: &SecretAttributes) -> Result<(), String>;
}

pub struct SecretServiceProvider<S: SecretServiceStore> {
    service: String,
    profile_id: String,
    reservations: Mutex<HashMap<String, String>>,
    store: S,
}

impl<S: SecretServiceStore> SecretServiceProvider<S> {
    pub fn new(
        service: impl Into<String>,
        profile_id: impl Into<String>,
        store: S,
    ) -> Result<Self, String> {
        let service = service.into();
        if service.is_empty() {
            return Err("the Secret Service namespace must not be empty".into());
        }
        Ok(Self {
            service,
            profile_id: normalize_profile_id(&profile_id.into())?,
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

    fn attributes(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
    ) -> Result<SecretAttributes, String> {
        if resource_id.is_empty() || resource_id.len() > MAX_RESOURCE_ID_BYTES {
            return Err("the credential resource id is empty or too long".into());
        }
        if !Self::kind_allowed(resource_type, kind) {
            return Err("the Secret Service item kind is not valid for this resource".into());
        }
        let mut attributes = SecretAttributes::new();
        attributes.insert("service".into(), self.service.clone());
        attributes.insert("profileId".into(), self.profile_id.clone());
        attributes.insert("resourceType".into(), resource_type.as_str().into());
        attributes.insert("resourceId".into(), resource_id.into());
        attributes.insert("version".into(), version.to_string());
        attributes.insert("kind".into(), kind.into());
        Ok(attributes)
    }

    fn label(
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
    ) -> String {
        format!(
            "terminal credential {} {} generation {} {}",
            resource_type.as_str(),
            resource_id,
            version,
            kind
        )
    }

    async fn one(&self, attributes: &SecretAttributes) -> Result<Option<Vec<u8>>, String> {
        let mut values = self.store.read(attributes).await?;
        match values.len() {
            0 => Ok(None),
            1 => Ok(Some(values.remove(0))),
            count => Err(format!(
                "the Secret Service returned {count} items for one exact key; refusing to choose one"
            )),
        }
    }
}

#[async_trait]
impl<S: SecretServiceStore> MigrationSecretProvider for SecretServiceProvider<S> {
    fn provider_id(&self) -> &str {
        SECRET_SERVICE_PROVIDER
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
            .map_err(|_| "the Secret Service reservation lock is poisoned".to_string())?;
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
        let attributes = self.attributes(resource_type, resource_id, version, kind)?;
        let Some(bytes) = self.one(&attributes).await? else {
            return Ok(None);
        };
        String::from_utf8(bytes)
            .map(|value| Some(Zeroizing::new(value)))
            .map_err(|_| "the Secret Service item is not valid UTF-8".to_string())
    }

    async fn write(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
        value: &SecretValue,
    ) -> Result<(), String> {
        let attributes = self.attributes(resource_type, resource_id, version, kind)?;
        let existing = self.store.read(&attributes).await?;
        if existing.len() > 1 {
            return Err(
                "the Secret Service already has multiple items for this exact key; refusing to overwrite ambiguity"
                    .into(),
            );
        }
        self.store
            .write(
                &attributes,
                &Self::label(resource_type, resource_id, version, kind),
                value.as_bytes(),
            )
            .await
    }

    async fn remove(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
    ) -> Result<(), String> {
        let attributes = self.attributes(resource_type, resource_id, version, kind)?;
        let existing = self.store.read(&attributes).await?;
        match existing.len() {
            0 => Ok(()),
            1 => self.store.delete(&attributes).await,
            count => Err(format!(
                "the Secret Service has {count} items for one exact key; refusing to delete ambiguity"
            )),
        }
    }
}

fn normalize_profile_id(raw: &str) -> Result<String, String> {
    uuid::Uuid::parse_str(raw)
        .map(|id| id.to_string())
        .map_err(|_| "the local profile id is not a valid UUID".to_string())
}

/// Map a provider error to the public status vocabulary without exposing values.
pub fn classify_status_error(detail: impl Into<String>) -> SecretServiceStatus {
    let detail = detail.into();
    let lower = detail.to_ascii_lowercase();
    let state = if lower.contains("prompt dismissed")
        || lower.contains("not authorized")
        || lower.contains("access denied")
        || lower.contains("permission denied")
    {
        "denied"
    } else if lower.contains("locked") {
        "locked"
    } else {
        "unavailable"
    };
    SecretServiceStatus {
        provider: SECRET_SERVICE_PROVIDER,
        state,
        detail: Some(detail),
    }
}

#[cfg(target_os = "linux")]
pub async fn platform_statuses() -> Vec<SecretServiceStatus> {
    use secret_service::{EncryptionType, SecretService};

    let result = async {
        let service = SecretService::connect(EncryptionType::Dh).await?;
        let collection = service.get_default_collection().await?;
        Ok::<bool, secret_service::Error>(collection.is_locked().await?)
    }
    .await;

    match result {
        Ok(false) => vec![SecretServiceStatus {
            provider: SECRET_SERVICE_PROVIDER,
            state: "available",
            detail: None,
        }],
        Ok(true) => vec![SecretServiceStatus {
            provider: SECRET_SERVICE_PROVIDER,
            state: "locked",
            detail: Some("the login Secret Service collection is locked".into()),
        }],
        Err(error) => vec![classify_status_error(error.to_string())],
    }
}

#[cfg(target_os = "linux")]
pub struct NativeSecretServiceStore;

#[cfg(target_os = "linux")]
mod native {
    use super::*;
    use secret_service::{EncryptionType, SecretService};

    fn map_error(error: secret_service::Error) -> String {
        error.to_string()
    }

    fn attribute_map(attributes: &SecretAttributes) -> HashMap<&str, &str> {
        attributes
            .iter()
            .map(|(key, value)| (key.as_str(), value.as_str()))
            .collect()
    }

    async fn collection<'a>(
        service: &'a SecretService<'a>,
    ) -> Result<secret_service::Collection<'a>, String> {
        service.get_default_collection().await.map_err(map_error)
    }

    #[async_trait]
    impl SecretServiceStore for NativeSecretServiceStore {
        async fn read(&self, attributes: &SecretAttributes) -> Result<Vec<Vec<u8>>, String> {
            let service = SecretService::connect(EncryptionType::Dh)
                .await
                .map_err(map_error)?;
            let collection = collection(&service).await?;
            let items = collection
                .search_items(attribute_map(attributes))
                .await
                .map_err(map_error)?;
            if items.len() > 1 {
                return Err(format!(
                    "the Secret Service returned {} items for one exact key; refusing to choose one",
                    items.len()
                ));
            }
            let mut values = Vec::with_capacity(items.len());
            for item in items {
                if item.is_locked().await.map_err(map_error)? {
                    // This is an explicit read/migration, never the status probe.
                    item.unlock().await.map_err(map_error)?;
                }
                values.push(item.get_secret().await.map_err(map_error)?);
            }
            Ok(values)
        }

        async fn write(
            &self,
            attributes: &SecretAttributes,
            label: &str,
            value: &[u8],
        ) -> Result<(), String> {
            let service = SecretService::connect(EncryptionType::Dh)
                .await
                .map_err(map_error)?;
            let collection = collection(&service).await?;
            let existing = collection
                .search_items(attribute_map(attributes))
                .await
                .map_err(map_error)?;
            if existing.len() > 1 {
                return Err(
                    "the Secret Service already has multiple items for this exact key; refusing to overwrite ambiguity"
                        .into(),
                );
            }
            collection
                .create_item(label, attribute_map(attributes), value, true, "text/plain")
                .await
                .map_err(map_error)?;
            Ok(())
        }

        async fn delete(&self, attributes: &SecretAttributes) -> Result<(), String> {
            let service = SecretService::connect(EncryptionType::Dh)
                .await
                .map_err(map_error)?;
            let collection = collection(&service).await?;
            let items = collection
                .search_items(attribute_map(attributes))
                .await
                .map_err(map_error)?;
            if items.len() > 1 {
                return Err(format!(
                    "the Secret Service returned {} items for one exact key; refusing to delete ambiguity",
                    items.len()
                ));
            }
            for item in items {
                item.delete().await.map_err(map_error)?;
            }
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct MemoryStore {
        entries: Mutex<Vec<(SecretAttributes, Vec<u8>)>>,
    }

    impl MemoryStore {
        fn duplicate(&self, attributes: &SecretAttributes, value: &[u8]) {
            self.entries
                .lock()
                .expect("lock")
                .push((attributes.clone(), value.to_vec()));
        }
    }

    #[async_trait]
    impl SecretServiceStore for MemoryStore {
        async fn read(&self, attributes: &SecretAttributes) -> Result<Vec<Vec<u8>>, String> {
            Ok(self
                .entries
                .lock()
                .expect("lock")
                .iter()
                .filter(|(saved, _)| saved == attributes)
                .map(|(_, value)| value.clone())
                .collect())
        }

        async fn write(
            &self,
            attributes: &SecretAttributes,
            _label: &str,
            value: &[u8],
        ) -> Result<(), String> {
            let mut entries = self.entries.lock().expect("lock");
            entries.retain(|(saved, _)| saved != attributes);
            entries.push((attributes.clone(), value.to_vec()));
            Ok(())
        }

        async fn delete(&self, attributes: &SecretAttributes) -> Result<(), String> {
            self.entries
                .lock()
                .expect("lock")
                .retain(|(saved, _)| saved != attributes);
            Ok(())
        }
    }

    fn provider(store: MemoryStore) -> SecretServiceProvider<MemoryStore> {
        SecretServiceProvider::new(
            SECRET_SERVICE_NAMESPACE,
            "00000000-0000-4000-8000-000000000001",
            store,
        )
        .expect("provider")
    }

    #[tokio::test]
    async fn roundtrip_is_bound_to_profile_and_kind() {
        let subject = provider(MemoryStore::default());
        let value = Zeroizing::new("secret value".to_string());
        subject
            .write(
                CredentialResourceType::Host,
                "host-1",
                2,
                "password",
                &value,
            )
            .await
            .expect("write");
        let read = subject
            .read(CredentialResourceType::Host, "host-1", 2, "password")
            .await
            .expect("read")
            .expect("value");
        assert_eq!(read.as_str(), "secret value");
        assert!(subject
            .read(CredentialResourceType::SshKey, "host-1", 2, "password")
            .await
            .is_err());
    }

    #[tokio::test]
    async fn duplicate_matches_are_refused_instead_of_picking_one() {
        let store = MemoryStore::default();
        let subject = provider(store);
        let attributes = subject
            .attributes(CredentialResourceType::Host, "host-1", 1, "password")
            .expect("attributes");
        subject.store.duplicate(&attributes, b"one");
        subject.store.duplicate(&attributes, b"two");
        assert!(subject
            .read(CredentialResourceType::Host, "host-1", 1, "password")
            .await
            .is_err());
        assert!(subject
            .remove(CredentialResourceType::Host, "host-1", 1, "password")
            .await
            .is_err());
    }

    #[tokio::test]
    async fn remove_is_idempotent_and_reservation_is_owner_scoped() {
        let subject = provider(MemoryStore::default());
        subject
            .remove(CredentialResourceType::Host, "host-1", 1, "password")
            .await
            .expect("absent remove");
        assert!(subject
            .reserve_version(CredentialResourceType::Host, "host-1", 3, "op-a")
            .await
            .expect("reserve"));
        assert!(subject
            .reserve_version(CredentialResourceType::Host, "host-1", 3, "op-a")
            .await
            .expect("same owner"));
        assert!(!subject
            .reserve_version(CredentialResourceType::Host, "host-1", 3, "op-b")
            .await
            .expect("other owner"));
    }

    #[test]
    fn status_errors_are_classified_without_secret_material() {
        assert_eq!(
            classify_status_error("SS error: prompt dismissed").state,
            "denied"
        );
        assert_eq!(
            classify_status_error("SS Error: object locked").state,
            "locked"
        );
        assert_eq!(
            classify_status_error("no secret service provider or dbus session found").state,
            "unavailable"
        );
    }

    #[test]
    fn invalid_profile_ids_are_refused() {
        assert!(SecretServiceProvider::new(
            SECRET_SERVICE_NAMESPACE,
            "not-a-uuid",
            MemoryStore::default()
        )
        .is_err());
    }

    #[test]
    fn attributes_contain_no_secret_values() {
        let subject = provider(MemoryStore::default());
        let attributes = subject
            .attributes(CredentialResourceType::Model, "profile-1", 4, "password")
            .expect("attributes");
        assert_eq!(
            attributes.get("profileId").map(String::as_str),
            Some("00000000-0000-4000-8000-000000000001")
        );
        assert_eq!(
            attributes.get("resourceType").map(String::as_str),
            Some("model")
        );
        assert!(!attributes
            .values()
            .any(|value| value.contains("secret value")));
    }
}
