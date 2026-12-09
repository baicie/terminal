//! Fixed, read-only Server Inspector probe intents.
//!
//! The Inspector must not be a generic command runner. The renderer names one of
//! three known intents; the command string is selected here, in Rust, from a
//! compile-time allowlist. There is no user-controlled command, path, or shell
//! fragment in this path.
//!
//! The probe still runs through `session_exec`, which opens a separate exec
//! channel. That is deliberate: the inspector's channel must never carry the
//! interactive shell's bytes or participate in OUTPUT ACK accounting.

use serde::{Deserialize, Serialize};

use crate::session::{ExecResult, SessionError};

/// The only probe intents the renderer may request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum InspectorProbeKind {
    /// `uname -s`, used to select a platform probe.
    Detect,
    /// `cmd /c ver`, tried only when `uname -s` produced no output. Windows
    /// OpenSSH commonly starts cmd.exe, where `uname` does not exist.
    DetectWindows,
    Linux,
    Darwin,
    Windows,
    LinuxProcesses,
    MacosProcesses,
    WindowsProcesses,
    LinuxLogs,
    MacosLogs,
    WindowsLogs,
}

/// `uname -s` is the platform gate. It exists on every Unix host the product
/// supports.
pub(crate) const DETECT_COMMAND: &str = "uname -s";

/// The Windows fallback detection, tried after an empty `uname -s` result.
pub(crate) const DETECT_WINDOWS_COMMAND: &str = "cmd /c ver";

/// The Linux reading. Every command is a literal; the joined script has no
/// interpolation point.
pub(crate) const LINUX_PROBE_COMMAND: &str = concat!(
    r#"echo "os=$(uname -s)""#,
    "; ",
    r#"echo "uptime=$(cut -d. -f1 /proc/uptime 2>/dev/null)""#,
    "; ",
    r#"echo "load=$(cat /proc/loadavg 2>/dev/null | cut -d" " -f1-3)""#,
    "; ",
    r#"echo "mem=$(free -b 2>/dev/null | awk '/^Mem:/ {print $2" "$3}')""#,
    "; ",
    r#"echo "disk=$(df -B1 / 2>/dev/null | awk 'NR==2 {print $2" "$3}')""#,
);

/// The macOS reading. `uptime` is a boot timestamp; the parser converts it to
/// seconds. `sysctl -n kern.boottime` is the macOS spelling; Linux has no
/// `kern.boottime`, so that branch is selected only after `uname -s` says Darwin.
pub(crate) const DARWIN_PROBE_COMMAND: &str = concat!(
    r#"echo "os=$(uname -s)""#,
    "; ",
    r#"echo "load=$(sysctl -n vm.loadavg 2>/dev/null | tr -d "{}" | xargs)""#,
    "; ",
    r#"echo "uptime=$(sysctl -n kern.boottime 2>/dev/null | sed 's/[^0-9]*sec = \([0-9]*\).*/\1/')""#,
    "; ",
    r#"echo "mem=$(vm_stat 2>/dev/null | awk -v total=$(sysctl -n hw.memsize 2>/dev/null) '/page size of/ {ps=$8} /Pages active:/ {a=$3; seen=1} /Pages wired down:/ {w=$4} /Pages occupied by compressor:/ {c=$5} END {if (seen && ps > 0 && total > 0) printf "%.0f %d", (a+w+c)*ps, total}')""#,
    "; ",
    r#"echo "disk=$(df -k / 2>/dev/null | awk 'NR==2 {print $2*1024" "$3*1024}')""#,
);

/// The Windows reading.
///
/// `-EncodedCommand` takes UTF-16LE/base64, so the command survives both cmd.exe and
/// PowerShell default shells without a quoting layer. The PowerShell script is a
/// fixed constant; the renderer only names the intent.
pub(crate) const WINDOWS_PROBE_COMMAND: &str = concat!(
    "powershell -NoProfile -NonInteractive -EncodedCommand ",
    "JABvAHMAPQBHAGUAdAAtAEMAaQBtAEkAbgBzAHQAYQBuAGMAZQAgAFcAaQBuADMAMgBfAE8AcABlAHIAYQB0AGkAbgBnAFMAeQBzAHQAZQBtAAoAVwByAGkAdABlAC0ATwB1AHQAcAB1AHQAIAAoACcAbwBzAD0AJwAgACsAIAAkAG8AcwAuAEMAYQBwAHQAaQBvAG4AKQAKAFcAcgBpAHQAZQAtAE8AdQB0AHAAdQB0ACAAKAAnAHUAcAB0AGkAbQBlAD0AJwAgACsAIABbAG0AYQB0AGgAXQA6ADoAUgBvAHUAbgBkACgAKAAoAEcAZQB0AC0ARABhAHQAZQApAC0AJABvAHMALgBMAGEAcwB0AEIAbwBvAHQAVQBwAFQAaQBtAGUAKQAuAFQAbwB0AGEAbABTAGUAYwBvAG4AZABzACkAKQAKAFcAcgBpAHQAZQAtAE8AdQB0AHAAdQB0ACAAKAAnAG0AZQBtAD0AJwAgACsAIAAoACQAbwBzAC4AVABvAHQAYQBsAFYAaQBzAGkAYgBsAGUATQBlAG0AbwByAHkAUwBpAHoAZQAqADEAMAAyADQAKQAgACsAIAAnACAAJwAgACsAIAAoACgAJABvAHMALgBUAG8AdABhAGwAVgBpAHMAaQBiAGwAZQBNAGUAbQBvAHIAeQBTAGkAegBlAC0AJABvAHMALgBGAHIAZQBlAFAAaAB5AHMAaQBjAGEAbABNAGUAbQBvAHIAeQApACoAMQAwADIANAApACkACgAkAGQAPQBHAGUAdAAtAFAAUwBEAHIAaQB2AGUAIABDAAoAaQBmACAAKAAkAGQAKQAgAHsAIABXAHIAaQB0AGUALQBPAHUAdABwAHUAdAAgACgAJwBkAGkAcwBrAD0AJwAgACsAIAAoACQAZAAuAFUAcwBlAGQAKwAkAGQALgBGAHIAZQBlACkAIAArACAAJwAgACcAIAArACAAJABkAC4AVQBzAGUAZAApACAAfQAKAA=="
);

/// Linux/macOS process samples. `ps` is fixed; the renderer never supplies a
/// sort key or a row count.
pub(crate) const LINUX_PROCESSES_COMMAND: &str =
    "ps -eo pid=,pcpu=,rss=,stat=,comm= --sort=-pcpu | head -n 100";
pub(crate) const MACOS_PROCESSES_COMMAND: &str =
    "ps -axo pid=,pcpu=,rss=,stat=,comm= -r | head -n 100";

/// Windows process sampling. `CPU` is cumulative CPU time, so the parser reports
/// it as unavailable rather than pretending it is an instantaneous percentage.
pub(crate) const WINDOWS_PROCESSES_COMMAND: &str = concat!(
    "powershell -NoProfile -NonInteractive -EncodedCommand ",
    "RwBlAHQALQBQAHIAbwBjAGUAcwBzACAAfAAgAFMAbwByAHQALQBPAGIAagBlAGMAdAAgAEMAUABVACAALQBEAGUAcwBjAGUAbgBkAGkAbgBnACAAfAAgAFMAZQBsAGUAYwB0AC0ATwBiAGoAZQBjAHQAIAAtAEYAaQByAHMAdAAgADEAMAAwACAAfAAgAEYAbwByAEUAYQBjAGgALQBPAGIAagBlAGMAdAAgAHsAIAAiACQAKAAkAF8ALgBJAGQAKQB8ACQAKAAkAF8ALgBQAHIAbwBjAGUAcwBzAE4AYQBtAGUAKQB8ACQAKAAkAF8ALgBDAFAAVQApAHwAJAAoACQAXwAuAFcAbwByAGsAaQBuAGcAUwBlAHQANgA0ACkAIgAgAH0A"
);

/// Log commands are deliberately best-effort: a host may have no journal, no
/// readable system log, or no permission for `log show`. An empty result is a
/// successful "nothing available", not a failed probe.
pub(crate) const LINUX_LOGS_COMMAND: &str = concat!(
    "journalctl -n 200 --no-pager -o short-iso 2>/dev/null",
    " || tail -n 200 /var/log/syslog 2>/dev/null",
    " || tail -n 200 /var/log/messages 2>/dev/null"
);
pub(crate) const MACOS_LOGS_COMMAND: &str = concat!(
    "/usr/bin/log show --last 2m --style compact 2>/dev/null | tail -n 200",
    " || tail -n 200 /var/log/system.log 2>/dev/null"
);
pub(crate) const WINDOWS_LOGS_COMMAND: &str = concat!(
    "powershell -NoProfile -NonInteractive -EncodedCommand ",
    "RwBlAHQALQBXAGkAbgBFAHYAZQBuAHQAIAAtAEwAbwBnAE4AYQBtAGUAIABTAHkAcwB0AGUAbQAgAC0ATQBhAHgARQB2AGUAbgB0AHMAIAAyADAAMAAgAHwAIABGAG8AcgBFAGEAYwBoAC0ATwBiAGoAZQBjAHQAIAB7ACAAIgAkACgAJABfAC4AVABpAG0AZQBDAHIAZQBhAHQAZQBkAC4AVABvAFMAdAByAGkAbgBnACgAJwBvACcAKQApAHwAJAAoACQAXwAuAEwAZQB2AGUAbABEAGkAcwBwAGwAYQB5AE4AYQBtAGUAKQB8ACQAKAAkAF8ALgBNAGUAcwBzAGEAZwBlACAALQByAGUAcABsAGEAYwBlACAAIgBgAHIAPwBgAG4AIgAsACAAJwAgACcAKQAiACAAfQA="
);

/// Resolve an intent to its fixed command. Exhaustive by construction: adding a
/// variant without a command is a compile error.
pub(crate) fn probe_command(kind: InspectorProbeKind) -> &'static str {
    match kind {
        InspectorProbeKind::Detect => DETECT_COMMAND,
        InspectorProbeKind::DetectWindows => DETECT_WINDOWS_COMMAND,
        InspectorProbeKind::Linux => LINUX_PROBE_COMMAND,
        InspectorProbeKind::Darwin => DARWIN_PROBE_COMMAND,
        InspectorProbeKind::Windows => WINDOWS_PROBE_COMMAND,
        InspectorProbeKind::LinuxProcesses => LINUX_PROCESSES_COMMAND,
        InspectorProbeKind::MacosProcesses => MACOS_PROCESSES_COMMAND,
        InspectorProbeKind::WindowsProcesses => WINDOWS_PROCESSES_COMMAND,
        InspectorProbeKind::LinuxLogs => LINUX_LOGS_COMMAND,
        InspectorProbeKind::MacosLogs => MACOS_LOGS_COMMAND,
        InspectorProbeKind::WindowsLogs => WINDOWS_LOGS_COMMAND,
    }
}

/// What the renderer receives for one fixed probe exec.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InspectorExecResult {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
    /// The exact fixed command that ran. The panel shows this as provenance.
    pub command: String,
    /// True when the host-side output ceiling clipped this stdout.
    pub truncated: bool,
}

/// Diagnostics can print megabytes on a busy host. The renderer still applies
/// its own 100-row / 200-line / 32 KiB limits, but the IPC payload must already
/// be bounded before it crosses into JavaScript.
pub(crate) const MAX_DIAGNOSTIC_STDOUT_BYTES: usize = 32 * 1024;
/// Resource metrics are a handful of short lines. Bounding them in the SSH
/// reader keeps a misbehaving host from filling the process heap before the
/// renderer can apply its own limits.
pub(crate) const MAX_RESOURCE_STDOUT_BYTES: usize = 32 * 1024;

fn is_diagnostic(kind: InspectorProbeKind) -> bool {
    matches!(
        kind,
        InspectorProbeKind::LinuxProcesses
            | InspectorProbeKind::MacosProcesses
            | InspectorProbeKind::WindowsProcesses
            | InspectorProbeKind::LinuxLogs
            | InspectorProbeKind::MacosLogs
            | InspectorProbeKind::WindowsLogs
    )
}

fn bounded_stdout_limit(kind: InspectorProbeKind) -> Option<usize> {
    if is_diagnostic(kind) {
        Some(MAX_DIAGNOSTIC_STDOUT_BYTES)
    } else if matches!(
        kind,
        InspectorProbeKind::Linux | InspectorProbeKind::Darwin | InspectorProbeKind::Windows
    ) {
        Some(MAX_RESOURCE_STDOUT_BYTES)
    } else {
        None
    }
}

/// Keep a valid UTF-8 prefix no larger than `max_bytes`.
fn truncate_utf8_prefix(value: &str, max_bytes: usize) -> (String, bool) {
    if value.len() <= max_bytes {
        return (value.to_string(), false);
    }
    let mut end = max_bytes;
    while end > 0 && !value.is_char_boundary(end) {
        end -= 1;
    }
    (value[..end].to_string(), true)
}

fn validate_request_id(request_id: &str) -> Result<(), SessionError> {
    let valid = !request_id.is_empty()
        && request_id.len() <= 128
        && request_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b':'));
    if valid {
        Ok(())
    } else {
        Err(SessionError::InvalidInput(
            "inspector request id is invalid".to_string(),
        ))
    }
}

fn internal_exec_id(request_id: &str) -> String {
    // Namespaced so a renderer-supplied request id cannot collide with another
    // feature's exec id. Cancellation uses the same derivation.
    format!("inspector:{request_id}")
}

#[tauri::command]
pub async fn inspector_exec(
    session_id: String,
    request_id: String,
    probe_kind: InspectorProbeKind,
    timeout_ms: Option<u64>,
) -> Result<InspectorExecResult, SessionError> {
    validate_request_id(&request_id)?;
    let command = probe_command(probe_kind);
    let limit = bounded_stdout_limit(probe_kind);
    let result: ExecResult = if let Some(limit) = limit {
        crate::commands::session_exec_limited(
            session_id,
            command.to_string(),
            timeout_ms,
            Some(internal_exec_id(&request_id)),
            limit,
        )
        .await?
    } else {
        crate::commands::session_exec(
            session_id,
            command.to_string(),
            timeout_ms,
            Some(internal_exec_id(&request_id)),
        )
        .await?
    };
    let (stdout, inspector_truncated) = if let Some(limit) = limit {
        truncate_utf8_prefix(&result.stdout, limit)
    } else {
        (result.stdout, false)
    };
    Ok(InspectorExecResult {
        stdout,
        stderr: result.stderr,
        exit_code: result.exit_code,
        command: command.to_string(),
        truncated: result.truncated || inspector_truncated,
    })
}

/// Cancel the exec belonging to one request. A second request on the same
/// session cannot cancel the first by accident.
#[tauri::command]
pub async fn inspector_exec_cancel(request_id: String) -> Result<bool, SessionError> {
    validate_request_id(&request_id)?;
    crate::commands::session_exec_cancel(internal_exec_id(&request_id)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_intent_resolves_to_a_fixed_literal() {
        for kind in [
            InspectorProbeKind::Detect,
            InspectorProbeKind::DetectWindows,
            InspectorProbeKind::Linux,
            InspectorProbeKind::Darwin,
            InspectorProbeKind::Windows,
            InspectorProbeKind::LinuxProcesses,
            InspectorProbeKind::MacosProcesses,
            InspectorProbeKind::WindowsProcesses,
            InspectorProbeKind::LinuxLogs,
            InspectorProbeKind::MacosLogs,
            InspectorProbeKind::WindowsLogs,
        ] {
            let command = probe_command(kind);
            assert!(!command.is_empty());
            // Command substitution is intentional; renderer substitution is not.
            assert!(!command.contains("${"), "{kind:?}: {command}");
            assert!(
                !command
                    .split(|c: char| !c.is_ascii_alphanumeric())
                    .any(|part| part.len() == 1 && part.chars().all(|c| c.is_ascii_uppercase())),
                "the probe must not reference shell variables: {kind:?}: {command}"
            );
        }
    }

    #[test]
    fn the_linux_probe_suppresses_missing_tools() {
        assert!(LINUX_PROBE_COMMAND.contains("2>/dev/null"));
        for line in ["os=", "uptime=", "load=", "mem=", "disk="] {
            assert!(LINUX_PROBE_COMMAND.contains(line), "missing {line}");
        }
    }

    #[test]
    fn resource_and_diagnostic_probes_are_bounded_before_ipc() {
        assert_eq!(
            bounded_stdout_limit(InspectorProbeKind::Linux),
            Some(MAX_RESOURCE_STDOUT_BYTES)
        );
        assert_eq!(
            bounded_stdout_limit(InspectorProbeKind::Darwin),
            Some(MAX_RESOURCE_STDOUT_BYTES)
        );
        assert_eq!(
            bounded_stdout_limit(InspectorProbeKind::Windows),
            Some(MAX_RESOURCE_STDOUT_BYTES)
        );
        assert_eq!(
            bounded_stdout_limit(InspectorProbeKind::LinuxLogs),
            Some(MAX_DIAGNOSTIC_STDOUT_BYTES)
        );
        assert_eq!(bounded_stdout_limit(InspectorProbeKind::Detect), None);
    }

    #[test]
    fn the_darwin_uptime_probe_cannot_select_the_usec_field() {
        let uptime_line = DARWIN_PROBE_COMMAND
            .split("; ")
            .find(|part| part.contains("kern.boottime"))
            .expect("darwin probe must read kern.boottime");
        assert!(!uptime_line.contains("s/.*sec"));
        assert!(uptime_line.contains("s/[^0-9]*sec"));
    }

    #[test]
    fn the_darwin_memory_probe_requires_vm_stat_counters() {
        let mem_line = DARWIN_PROBE_COMMAND;
        assert!(mem_line.contains("seen=1"));
        assert!(mem_line.contains("if (seen"));
        assert!(!mem_line.contains("END {printf"));
    }

    #[test]
    fn unknown_probe_kinds_are_rejected_by_deserialization() {
        assert!(serde_json::from_str::<InspectorProbeKind>("\"linux\"").is_ok());
        assert!(serde_json::from_str::<InspectorProbeKind>("\"windows\"").is_ok());
        assert!(serde_json::from_str::<InspectorProbeKind>("\"detect-windows\"").is_ok());
        assert!(serde_json::from_str::<InspectorProbeKind>("\"linux-processes\"").is_ok());
        assert!(serde_json::from_str::<InspectorProbeKind>("\"macos-logs\"").is_ok());
        assert!(serde_json::from_str::<InspectorProbeKind>("\"rm -rf /\"").is_err());
    }

    #[test]
    fn the_windows_command_is_fixed_and_decodes_to_the_expected_script() {
        use base64::Engine;
        assert!(DETECT_WINDOWS_COMMAND == "cmd /c ver");
        let encoded = WINDOWS_PROBE_COMMAND
            .strip_prefix("powershell -NoProfile -NonInteractive -EncodedCommand ")
            .expect("windows probe must use an encoded command");
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .expect("encoded command must be base64");
        assert!(bytes.len().is_multiple_of(2));
        let units: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        let script = String::from_utf16(&units).expect("script must be valid UTF-16");
        for fragment in [
            "Win32_OperatingSystem",
            "LastBootUpTime",
            "TotalVisibleMemorySize",
            "FreePhysicalMemory",
            "Get-PSDrive C",
        ] {
            assert!(script.contains(fragment), "missing {fragment}");
        }
    }

    #[test]
    fn diagnostic_commands_are_fixed_and_windows_scripts_decode() {
        use base64::Engine;
        assert!(LINUX_PROCESSES_COMMAND.contains("ps -eo"));
        assert!(MACOS_PROCESSES_COMMAND.contains("ps -axo"));
        assert!(LINUX_LOGS_COMMAND.contains("journalctl"));
        assert!(MACOS_LOGS_COMMAND.contains("log show"));

        for (command, fragments) in [
            (
                WINDOWS_PROCESSES_COMMAND,
                vec!["Get-Process", "WorkingSet64"],
            ),
            (
                WINDOWS_LOGS_COMMAND,
                vec!["Get-WinEvent", "LevelDisplayName"],
            ),
        ] {
            let encoded = command
                .strip_prefix("powershell -NoProfile -NonInteractive -EncodedCommand ")
                .expect("diagnostic windows probe must be encoded");
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(encoded)
                .expect("diagnostic command must be base64");
            let units: Vec<u16> = bytes
                .chunks_exact(2)
                .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
                .collect();
            let script = String::from_utf16(&units).expect("valid UTF-16");
            for fragment in fragments {
                assert!(script.contains(fragment), "missing {fragment}");
            }
        }
    }

    #[test]
    fn diagnostic_output_is_bounded_on_a_utf8_boundary() {
        assert!(is_diagnostic(InspectorProbeKind::LinuxLogs));
        assert!(is_diagnostic(InspectorProbeKind::WindowsProcesses));
        assert!(!is_diagnostic(InspectorProbeKind::Linux));

        let value = "中".repeat(MAX_DIAGNOSTIC_STDOUT_BYTES);
        let (bounded, truncated) = truncate_utf8_prefix(&value, MAX_DIAGNOSTIC_STDOUT_BYTES);
        assert!(truncated);
        assert!(bounded.len() <= MAX_DIAGNOSTIC_STDOUT_BYTES);
        assert!(bounded.is_char_boundary(bounded.len()));
        assert_eq!(bounded, "中".repeat(MAX_DIAGNOSTIC_STDOUT_BYTES / 3));
    }

    #[test]
    fn request_ids_are_bounded_and_character_checked() {
        assert!(validate_request_id("inspector-1").is_ok());
        assert!(validate_request_id("").is_err());
        assert!(validate_request_id("bad id").is_err());
        assert!(validate_request_id("bad;rm").is_err());
        assert!(validate_request_id(&"a".repeat(129)).is_err());
    }
}
