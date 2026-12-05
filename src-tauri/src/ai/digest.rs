//! The approval digest: SHA-256 over the UTF-8 bytes of the final text.
//!
//! ## Why this exists twice
//!
//! The frontend builds an [`crate::ai::ApprovedContext`] from the text the user
//! selected, shows it in a preview, and records a digest of it. Moving the request
//! to Rust means the text crosses the IPC boundary — and a boundary that trusts the
//! digest it was handed proves nothing. The backend recomputes the digest over the
//! text it is about to send and refuses a mismatch, so "the text changed after the
//! user approved it" is detected on the side that actually sends it.
//!
//! That only works if both sides hash the same bytes. The frontend hashes the UTF-8
//! encoding of the string with Web Crypto; Rust feeds the same UTF-8 bytes to
//! `sha2`. The fixed vectors below cover ASCII, CJK, emoji, CRLF and a 1,000-byte
//! input, and were produced independently with Node's `crypto.createHash`.

use sha2::{Digest, Sha256};

/// Lowercase hex SHA-256 of the UTF-8 bytes of `text`.
pub fn digest(text: &str) -> String {
    let digest = Sha256::digest(text.as_bytes());
    hex::encode(digest)
}

#[cfg(test)]
mod tests {
    use super::digest;

    /// Produced with Node's `crypto.createHash('sha256')`, independently of either
    /// implementation. A drift on either side turns every request into
    /// `context-changed`, so these are the contract.
    #[test]
    fn matches_the_frontend_implementation_on_known_vectors() {
        let vectors = [
            (
                "",
                "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            ),
            (
                "kubectl get pods",
                "65fc12be8f0f47e291c57db9fabd7f7d8e85bbeb1e25d55806e52ea4596d5339",
            ),
            (
                "héllo 世界 🙂",
                "c13a1267382c69367ff1883513a27f534327f948dbd33050c6bcc365c498fcb1",
            ),
            (
                &"a".repeat(1000),
                "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3",
            ),
            (
                "line1\r\nline2\n中文🙂",
                "6af423f06c89c559b203b820a7c57df5dbe0d2588409929089adce0fb06fab3d",
            ),
        ];
        for (text, expected) in vectors {
            assert_eq!(digest(text), expected, "digest mismatch for {text:?}");
        }
    }

    /// The digest is over UTF-8 bytes, so the same Unicode string always agrees
    /// across JS and Rust even though their in-memory representations differ.
    #[test]
    fn hashes_utf8_bytes_consistently() {
        assert_eq!(digest("🙂"), digest("\u{1f642}"));
        assert_ne!(digest("🙂"), digest(""));
        assert_ne!(digest("😀"), digest("😁"));
    }
}
