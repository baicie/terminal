//! Terminal module
//!
//! This module provides re-exports for terminal-related types and functions.

mod agent;
// UX-4's model transport. Non-default: a build without `ai` has no IPC command that
// can reach a model at all. `scripts/check-ai-isolation.mjs` proves the absence.
#[cfg(feature = "ai")]
mod ai;
mod commands;
mod credential_commands;
mod credential_keychain;
mod credential_migration;
mod credential_ref;
mod credential_secret_service;
mod credential_session;
mod credential_windows;
mod db_import;
mod db_recovery;
mod errors;
#[cfg(feature = "smoke-probe")]
mod input_probe;
mod inspector;
#[cfg(test)]
mod inspector_probe_e2e_tests;
mod log_export;
mod path_lock;
mod port_forward;
#[cfg(feature = "smoke-probe")]
mod raw_input_probe;
#[cfg(feature = "smoke-probe")]
mod remote_prompt_probe;
mod serial;
mod sftp;
#[cfg(test)]
mod sftp_command_e2e_tests;
// IPC-boundary tests: `tauri::test::mock_runtime` runs the real `#[tauri::command]`
// wrapper, which the command-level suite above explicitly does not. Gated on `gui-e2e`
// because it needs the `tauri/test` feature.
mod sftp_download;
#[cfg(test)]
mod sftp_download_tests;
#[cfg(all(test, feature = "gui-e2e"))]
mod sftp_ipc_e2e_tests;
mod sftp_upload;
#[cfg(feature = "smoke-probe")]
mod shell_interaction_probe;
mod shutdown;
mod ssh_host_key;
mod startup_trace;
mod state;
mod storage;
#[cfg(feature = "smoke-probe")]
mod terminal_smoke;
mod tray;
#[cfg(feature = "smoke-updater")]
mod updater_probe;
mod user_backup;
#[cfg(test)]
mod user_backup_tests;
mod user_restore;
mod vault;
mod window_cmd;

// Session 模块 - 统一会话抽象层
pub mod session;

// Re-export session types for public API
pub use session::{
    ChannelConfig, ChannelManager, ExecResult, JumpHostConfig, KeyGenResult, SessionChannel,
    SessionConfig, SessionError, SessionInfo, SessionManager, SessionOutput, SessionState,
    SessionType, SshConfig,
};

use commands::{
    key_generate, session_ack_output, session_cancel_connection, session_close,
    session_create_local, session_create_ssh_agent, session_create_ssh_cert,
    session_create_ssh_jump, session_create_ssh_key, session_create_ssh_password, session_exec,
    session_exec_cancel, session_list, session_resize, session_write, session_write_raw,
};
use credential_commands::credential_migrate_resource;
use credential_keychain::{credential_local_profile_id, credential_provider_status};
use credential_session::session_create_ssh_saved;
use db_import::{backup_database_before_migration, database_pool_is_closed, import_backup_data};
use db_recovery::{
    database_migration_completed, db_recovery_retry, db_recovery_status, runtime_instance_lock_held,
};
#[cfg(feature = "smoke-probe")]
use input_probe::{
    input_probe_config, input_probe_diag, input_probe_focus, input_probe_ready, input_probe_result,
    InputProbeState,
};
use inspector::{inspector_exec, inspector_exec_cancel};
use port_forward::{port_forward_list, port_forward_start, port_forward_stop};
#[cfg(feature = "smoke-probe")]
use raw_input_probe::{raw_input_probe_config, raw_input_probe_result, RawInputProbeState};
#[cfg(feature = "smoke-probe")]
use remote_prompt_probe::{
    remote_prompt_probe_config, remote_prompt_probe_observed, RemotePromptProbeState,
};
use serial::{
    serial_baud_rates, serial_connect, serial_disconnect, serial_is_connected, serial_list,
    serial_write, serial_write_raw,
};
use sftp::{
    sftp_cancel_transfer, sftp_connect, sftp_delete, sftp_download, sftp_list, sftp_local_checksum,
    sftp_mkdir, sftp_remote_checksum, sftp_rename, sftp_resolve_path, sftp_upload,
};
#[cfg(feature = "smoke-probe")]
use shell_interaction_probe::{shell_probe_config, shell_probe_result, ShellProbeState};
use ssh_host_key::{ssh_host_key_learn, ssh_host_key_probe, ssh_host_key_probe_via_jump};
use state::create_shared_state;
use storage::{
    storage_delete, storage_download, storage_health_check, storage_init, storage_list,
    storage_upload,
};
use tauri::Manager;
#[cfg(feature = "smoke-probe")]
use terminal_smoke::{
    terminal_smoke_complete, terminal_smoke_config, terminal_smoke_connected,
    terminal_smoke_emit_stale_output, terminal_smoke_host_wake, terminal_smoke_reconnect_policy,
    terminal_smoke_reconnect_requested, terminal_smoke_renderer_heartbeat_config,
    terminal_smoke_resources, TerminalSmokeState,
};
use vault::{
    vault_can_encrypt_for_team, vault_change_password, vault_create, vault_decrypt_for_team,
    vault_delete, vault_encrypt_for_team, vault_exists, vault_get, vault_is_unlocked, vault_list,
    vault_lock, vault_set, vault_unlock,
};
use window_cmd::{
    close_to_tray_enabled, get_close_to_tray, hide_main_window, is_main_window_focused,
    set_close_to_tray, show_main_window,
};

/// 初始化结构化日志（tracing）。
///
/// - 默认级别：`info`，可通过 `RUST_LOG` env 覆盖（与原 env_logger 兼容）
/// - 桥接 `log` crate：第三方依赖（russh, tauri 等）的 `log::info!` 也会
///   被路由到 tracing subscriber，统一输出格式
/// - 输出包含：时间戳、target（模块路径）、级别、字段（结构化）
fn init_tracing() {
    use tracing_subscriber::{fmt, prelude::*, EnvFilter};

    // 兼容旧 RUST_LOG 配置；若未设置则默认 info 级别
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));

    let layer = fmt::layer()
        .with_target(true)
        .with_thread_ids(false)
        .with_line_number(false)
        .compact();

    let _ = tracing_subscriber::registry()
        .with(filter)
        .with(layer)
        .try_init();

    // 把 log crate 的事件桥接到 tracing
    let _ = tracing_log::LogTracer::init();
}

/// What the exit handler should do with one `ExitRequested` event.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ExitResponse {
    /// Cleanup already finished: request the exit again, out of band.
    Reissue,
    /// Not ours: a restart, which Tauri handles itself.
    LetItThrough,
    /// First request: cancel it, clean up, and exit afterwards.
    CleanUpFirst,
}

/// The exit handler's decision, extracted so it can be tested without a Tauri loop.
///
/// ## The defect this encodes
///
/// The handler used to `return` whenever cleanup was complete, expecting the cleanup
/// task's own `app.exit()` to have taken effect. It had not: `api.prevent_exit()` cancels
/// the request in flight, and the loop does not replay a cancelled request. Measured
/// through the product smoke harness — `finalized` → `exit cleanup: started` → `finished`
/// within 0.4 ms, then 210 s of nothing. The cleanup was never the problem.
fn exit_response(cleanup_complete: bool, code: Option<i32>) -> ExitResponse {
    if cleanup_complete {
        return if code == Some(tauri::RESTART_EXIT_CODE) {
            ExitResponse::LetItThrough
        } else {
            ExitResponse::Reissue
        };
    }
    if code == Some(tauri::RESTART_EXIT_CODE) {
        return ExitResponse::LetItThrough;
    }
    ExitResponse::CleanUpFirst
}

#[derive(Default)]
struct GracefulExitState {
    cleanup_started: std::sync::atomic::AtomicBool,
    cleanup_complete: std::sync::atomic::AtomicBool,
}

impl GracefulExitState {
    fn try_start_cleanup(&self) -> bool {
        !self.is_complete()
            && !self
                .cleanup_started
                .swap(true, std::sync::atomic::Ordering::AcqRel)
    }

    fn mark_complete(&self) {
        self.cleanup_complete
            .store(true, std::sync::atomic::Ordering::Release);
    }

    fn is_complete(&self) -> bool {
        self.cleanup_complete
            .load(std::sync::atomic::Ordering::Acquire)
    }
}

/// Bring the already-running instance to the front when a second launch is
/// refused by the single-instance plugin. If the window was closed while the
/// process stayed alive in the tray, it is rebuilt from the window config.
/// Smoke-build only: the frontend Vault probe runs when the test harness has
/// placed this marker inside the isolated app config directory. A normal build
/// never calls the probe at all (it is compiled behind VITE_TERMINAL_VAULT_PROBE),
/// and a production data directory does not contain the marker.
/// Smoke-build only result channel: the probe writes its structured result to
/// the path the harness put in `TERMINAL_VAULT_PROBE_RESULT`. Without the
/// `smoke-vault-probe` feature this command is a no-op in production builds.
#[tauri::command]
fn vault_probe_report(payload: String) -> bool {
    #[cfg(feature = "smoke-vault-probe")]
    {
        if let Ok(path) = std::env::var("TERMINAL_VAULT_PROBE_RESULT") {
            return std::fs::write(path, payload).is_ok();
        }
    }
    let _ = payload;
    false
}

#[tauri::command]
fn vault_probe_enabled(app: tauri::AppHandle) -> bool {
    app.path()
        .app_config_dir()
        .map(|directory| directory.join("vault-probe.enabled").is_file())
        .unwrap_or(false)
}

fn activate_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    } else if let Some(config) = app.config().app.windows.first().cloned() {
        match tauri::WebviewWindowBuilder::from_config(app, &config)
            .and_then(|builder| builder.build())
        {
            Ok(window) => {
                let _ = window.set_focus();
            }
            Err(error) => tracing::error!(error = %error, "could not recreate the main window"),
        }
    }
    // Test-only observation point: the single-instance E2E asserts that the
    // *first* process handled the second launch.
    if let Ok(path) = std::env::var("TERMINAL_SINGLE_INSTANCE_ACTIVATION_PATH") {
        use std::io::Write as _;
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
        {
            let _ = writeln!(file, "activated pid={}", std::process::id());
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_tracing();

    let shared_state = create_shared_state();
    crate::sftp::register_registry_lifecycle(&shared_state);
    let storage_manager = std::sync::Arc::new(crate::storage::StorageManager::new());
    /*
     * ## Test-only state, behind a feature
     *
     * Measured by the DDQ14 audit: these five `from_env()` calls ran in **every** build,
     * and `TerminalSmokeState::from_env()` reads `TERMINAL_SMOKE`. So a production binary
     * started with that variable entered "smoke" mode, took a caller-supplied result path
     * and wrote files with the app's own privileges. The commands that drive it were
     * registered unconditionally too — 20 of them.
     *
     * Gated on `smoke-probe`, the same shape `ai` and `smoke-vault-probe` already use:
     * `generate_handler!` re-emits the attribute on each arm, so a feature-off build has
     * no arm for these names rather than a stub that refuses. The environment variable
     * then has nothing to switch on, because the code that reads it is not there.
     *
     * The frontend half matters too: `terminal-bootstrap-default-dependencies.ts` called
     * five probe configs on every startup regardless of the build flag. With only the
     * Rust side gated, those invokes rejected and the bootstrap never completed — the app
     * rendered `main.tsx evaluated` and stopped, never creating its database. Measured,
     * and it is why both sides are guarded now.
     */
    #[cfg(feature = "smoke-probe")]
    let terminal_smoke_state = TerminalSmokeState::from_env();
    #[cfg(feature = "smoke-probe")]
    let input_probe_state = InputProbeState::from_env();
    #[cfg(feature = "smoke-probe")]
    let raw_input_probe_state = RawInputProbeState::from_env();
    #[cfg(feature = "smoke-probe")]
    let remote_prompt_probe_state = RemotePromptProbeState::from_env();
    #[cfg(feature = "smoke-probe")]
    let shell_probe_state = ShellProbeState::from_env();
    // One registry of in-flight AI runs: `ai_cancel` addresses a request id rather
    // than a global flag, so two surfaces cannot cancel each other and a late cancel
    // for a finished run cannot trip the next one. The whole module is compiled out
    // of a feature-off build, so this binding disappears with it.
    #[cfg(feature = "ai")]
    let ai_runs = ai::AiRuns::default();

    let app = tauri::Builder::default()
        // Must be the first plugin: the second launch has to be intercepted
        // before any window, database or recovery state exists in that process.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            activate_main_window(app);
        }))
        .manage(std::sync::Arc::clone(&shared_state))
        .manage(storage_manager)
        .manage(log_export::LogExportState::default());
    #[cfg(feature = "smoke-probe")]
    let app = app
        .manage(terminal_smoke_state)
        .manage(input_probe_state)
        .manage(raw_input_probe_state)
        .manage(remote_prompt_probe_state)
        .manage(shell_probe_state);
    #[cfg(feature = "ai")]
    let app = app.manage(ai_runs);
    let app = app
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        // Updater plugin: only checks and downloads when tauri.conf.json carries a
        // real plugins.updater.pubkey. The placeholder that ships in this
        // repository makes every check fail closed instead of trusting an
        // unsigned manifest.
        .plugin(tauri_plugin_updater::Builder::new().build());
    // Native GUI E2E: an in-process W3C WebDriver HTTP server on loopback, so a
    // real WebdriverIO client can drive this WebView. Compiled in only with the
    // non-default `gui-e2e` feature, and that feature is what
    // `scripts/check-gui-e2e-isolation.mjs` proves absent from a production build.
    //
    // The server binds loopback only; it is not a Tauri command surface and grants
    // no IPC permission (the plugin's ACL set is empty).
    #[cfg(feature = "gui-e2e")]
    let app = app.plugin(tauri_plugin_wdio_webdriver::init());
    let app = app
        .setup(|app| {
            tracing::info!("tauri app starting up");
            // Recovery runs before the webview can open the database: a partial
            // migration must be resolved against a verified snapshot, never by
            // silently rewriting the live file.
            app.manage(db_recovery::CompletionLedger::default());
            app.manage(db_recovery::RecoveryLock::default());
            app.manage(db_recovery::RuntimeInstanceLock::default());
            // The single-instance plugin normally exits a second process before
            // this point. This lifetime lock is the fail-closed backstop: even a
            // direct binary launch cannot reach the database while another
            // process owns this data directory.
            let recovery = match db_recovery::acquire_runtime_lock_for(app.handle()) {
                Ok(instance_lock) => {
                    app.state::<db_recovery::RuntimeInstanceLock>()
                        .set(instance_lock);
                    tauri::async_runtime::block_on(db_recovery::startup_recovery_locked(
                        app.handle(),
                    ))
                }
                Err(error) => {
                    tracing::error!(reason = %error, "refusing to open the database in a second instance");
                    db_recovery::manual_status(error)
                }
            };
            app.manage(db_recovery::RecoveryVerdict(std::sync::Mutex::new(recovery.clone())));
            /*
             * Written **after** `startup_recovery_locked` returned and the verdict was
             * stored, so it is evidence that recovery ran — unlike `tauri app starting up`
             * above, which precedes the call and therefore proves only that `setup` was
             * reached.
             *
             * The target is set explicitly so this line survives an `RUST_LOG` filter that
             * narrows other modules: the restart check in the GUI suite waits for it, and a
             * filter that dropped it would make a healthy startup look like a silent one.
             * Measured — the default filter hid this line and the check timed out on a
             * process whose log was full of `INFO startup: db bootstrap`.
             */
            tracing::info!(target: "startup", state = ?recovery.state, "startup-recovery");
            match recovery.state {
                db_recovery::RecoveryState::ManualInterventionRequired => {
                    tracing::error!(reason = %recovery.reason, "database needs manual recovery");
                }
                db_recovery::RecoveryState::RestoreInterrupted => {
                    tracing::error!(reason = %recovery.reason, "database restore was interrupted; next start will retry");
                }
                _ => {}
            }
            // Test-only updater runtime (feature + environment gated); no-op in
            // every production build.
            #[cfg(feature = "smoke-updater")]
            {
                updater_probe::record_boot(app.handle());
                updater_probe::maybe_start(app.handle());
            }
            // `terminal_smoke::setup` returns true when a smoke run has taken over the
            // app (its own window, no tray). Without the feature there is no smoke mode,
            // so the tray is always built — the behaviour a production build had.
            #[cfg(feature = "smoke-probe")]
            let smoke_active = terminal_smoke::setup(app);
            #[cfg(not(feature = "smoke-probe"))]
            let smoke_active = false;
            if !smoke_active {
                if let Err(e) = tray::build_tray(app.handle()) {
                    tracing::error!(error = %e, "failed to build tray icon");
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // 点 X 拦截：若用户在设置里开启了 minimize-to-tray，则隐藏窗口而非退出
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && close_to_tray_enabled() {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            // Session commands (unified API)
            session_create_local,
            session_cancel_connection,
            session_create_ssh_password,
            session_create_ssh_key,
            session_create_ssh_agent,
            session_create_ssh_cert,
            session_create_ssh_jump,
            session_write,
            session_write_raw,
            session_resize,
            session_ack_output,
            session_close,
            session_list,
            session_exec,
            session_exec_cancel,
            credential_provider_status,
            credential_local_profile_id,
            credential_migrate_resource,
            session_create_ssh_saved,
            inspector_exec,
            inspector_exec_cancel,
            key_generate,
            ssh_host_key_probe,
            ssh_host_key_probe_via_jump,
            ssh_host_key_learn,
            // SFTP commands
            sftp_connect,
            sftp_resolve_path,
            sftp_list,
            sftp_upload,
            sftp_cancel_transfer,
            sftp_download,
            sftp_mkdir,
            sftp_delete,
            sftp_rename,
            sftp_local_checksum,
            sftp_remote_checksum,
            // Port forwarding commands
            port_forward_start,
            port_forward_stop,
            port_forward_list,
            // Bounded log export (native save dialog + atomic temp)
            log_export::log_export_begin,
            log_export::log_export_write,
            log_export::log_export_finish,
            log_export::log_export_cancel,
            // Vault commands
            vault_exists,
            vault_create,
            vault_unlock,
            vault_lock,
            vault_is_unlocked,
            vault_set,
            vault_get,
            vault_list,
            vault_delete,
            vault_change_password,
            vault_encrypt_for_team,
            vault_decrypt_for_team,
            vault_can_encrypt_for_team,
            // AI transport (UX-4). `#[cfg]` on a handler entry is supported by
            // `generate_handler!`, which re-emits the attribute above each match arm —
            // so a feature-off build has no arm for these names, not a stub that
            // refuses. There is deliberately no command that returns a key.
            #[cfg(feature = "ai")]
            ai::ai_available,
            #[cfg(feature = "ai")]
            ai::ai_profiles_list,
            #[cfg(feature = "ai")]
            ai::ai_providers_list,
            #[cfg(feature = "ai")]
            ai::ai_generate,
            #[cfg(feature = "ai")]
            ai::ai_cancel,
            #[cfg(feature = "ai")]
            ai::ai_provider_test,
            #[cfg(feature = "ai")]
            ai::ai_models_discover,
            // Serial commands
            serial_list,
            serial_baud_rates,
            serial_connect,
            serial_write,
            serial_write_raw,
            serial_is_connected,
            serial_disconnect,
            // Backup import (single transaction on the plugin pool)
            import_backup_data,
            database_pool_is_closed,
            // Pre-migration snapshot of the same database, verified before the
            // frontend is allowed to rewrite the schema
            startup_trace::startup_stage,
            startup_trace::startup_stage_failed,
            backup_database_before_migration,
            // DDQ15 — a backup the user asked for, paired with the vault
            user_backup::backup_database_now,
            // RC TASK 04 — what a restore would do, verified before anything is replaced
            user_restore::user_backup_list,
            user_restore::user_backup_inspect,
            user_restore::user_backup_restore,
            db_recovery_status,
            db_recovery_retry,
            runtime_instance_lock_held,
            vault_probe_enabled,
            vault_probe_report,
            database_migration_completed,
            // Storage commands
            storage_init,
            storage_health_check,
            storage_upload,
            storage_download,
            storage_list,
            storage_delete,
            // Window / tray commands
            set_close_to_tray,
            get_close_to_tray,
            show_main_window,
            hide_main_window,
            is_main_window_focused,
            // Explicitly gated local terminal reliability smoke
            #[cfg(feature = "smoke-probe")]
            terminal_smoke_config,
            #[cfg(feature = "smoke-probe")]
            terminal_smoke_reconnect_policy,
            #[cfg(feature = "smoke-probe")]
            terminal_smoke_renderer_heartbeat_config,
            #[cfg(feature = "smoke-probe")]
            terminal_smoke_connected,
            #[cfg(feature = "smoke-probe")]
            terminal_smoke_resources,
            #[cfg(feature = "smoke-probe")]
            terminal_smoke_reconnect_requested,
            #[cfg(feature = "smoke-probe")]
            terminal_smoke_host_wake,
            #[cfg(feature = "smoke-probe")]
            terminal_smoke_emit_stale_output,
            #[cfg(feature = "smoke-probe")]
            terminal_smoke_complete,
            // Explicitly gated physical keyboard input probe
            #[cfg(feature = "smoke-probe")]
            input_probe_config,
            #[cfg(feature = "smoke-probe")]
            input_probe_diag,
            #[cfg(feature = "smoke-probe")]
            input_probe_focus,
            #[cfg(feature = "smoke-probe")]
            input_probe_ready,
            #[cfg(feature = "smoke-probe")]
            input_probe_result,
            #[cfg(feature = "smoke-probe")]
            raw_input_probe_config,
            #[cfg(feature = "smoke-probe")]
            raw_input_probe_result,
            // Explicitly gated remote shell prompt round-trip probe
            #[cfg(feature = "smoke-probe")]
            remote_prompt_probe_config,
            #[cfg(feature = "smoke-probe")]
            remote_prompt_probe_observed,
            #[cfg(feature = "smoke-probe")]
            shell_probe_config,
            #[cfg(feature = "smoke-probe")]
            shell_probe_result,
        ])
        .build(tauri::tauri_build_context!())
        .expect("error while building tauri application");

    let exit_state = std::sync::Arc::new(GracefulExitState::default());
    app.run(move |app, event| {
        let tauri::RunEvent::ExitRequested { api, code, .. } = event else {
            return;
        };
        /*
         * F09 — a completed cleanup does **not** make this exit request live again.
         *
         * `api.prevent_exit()` below cancels the request that is in flight; returning on
         * the next one relies on `app.exit()` having been called again in between. The
         * cleanup task does call it — but only after this callback has already returned
         * for the *first* request, and the loop does not replay a cancelled request.
         *
         * Measured, through the product smoke harness: `finalized` → `exit cleanup:
         * started` → `finished` all logged within 0.4 ms, then the process sat for the
         * harness's 210 s deadline. The cleanup was never the problem; the exit that
         * followed it was simply never dispatched.
         *
         * So: when cleanup is already complete, ask again out of band instead of
         * returning. `code` is carried through so a restart request keeps its code.
         */
        match exit_response(exit_state.is_complete(), code) {
            ExitResponse::Reissue => {
                let app = app.clone();
                std::thread::spawn(move || app.exit(code.unwrap_or_default()));
                return;
            }
            ExitResponse::LetItThrough => return,
            ExitResponse::CleanUpFirst => {}
        }

        api.prevent_exit();
        if !exit_state.try_start_cleanup() {
            return;
        }

        /*
         * No `app` clone: the cleanup ends with `std::process::exit` (see below), so this
         * task never needs the handle. It did when the last act was `app.exit()`, and the
         * unused binding survived that change — `clippy --all-targets -D warnings` is what
         * caught it.
         */
        let exit_state = std::sync::Arc::clone(&exit_state);
        let shared_state = std::sync::Arc::clone(&shared_state);
        tauri::async_runtime::spawn(async move {
            session::ssh::cancel_all_connection_attempts();
            let manager = session::get_session_manager();
            let cleanup = async {
                tokio::join!(
                    manager.shutdown(),
                    shutdown::close_shared_resources(&shared_state),
                );
            };
            if tokio::time::timeout(std::time::Duration::from_secs(10), cleanup)
                .await
                .is_err()
            {
                tracing::warn!("resource cleanup exceeded the application exit deadline");
            }

            exit_state.mark_complete();
            /*
             * F09 — leave the process directly, now that cleanup has finished.
             *
             * `app.exit()` only asks the runtime to request an exit, and the runtime
             * answers that request by running this callback again. `try_recv()` on the
             * exit-request channel is non-blocking, so the second `prevent_exit()` below
             * is a race against the same callback that just ran — measured through the
             * product smoke harness: cleanup logged `started` and `finished` within
             * 0.4 ms, then 210 s of nothing.
             *
             * By this point the sessions are closed, the shared resources are released,
             * and the exit code is decided. Asking the loop once more buys nothing and
             * can silently lose the request; `process::exit` is the honest end of a
             * cleanup that has already happened.
             */
            std::process::exit(code.unwrap_or_default());
        });
    });
}

#[cfg(test)]
mod tests {
    use super::{exit_response, ExitResponse, GracefulExitState};

    #[test]
    fn a_finished_cleanup_asks_for_the_exit_again() {
        /*
         * Measured regression: returning here left the process alive for the harness's
         * full 210 s deadline. `api.prevent_exit()` had already cancelled the request
         * that would have carried the cleanup task's own `app.exit()`.
         */
        assert_eq!(exit_response(true, None), ExitResponse::Reissue);
        assert_eq!(exit_response(true, Some(0)), ExitResponse::Reissue);
        assert_eq!(exit_response(true, Some(1)), ExitResponse::Reissue);
        // A restart is Tauri's own protocol and must not be reissued by us.
        assert_eq!(
            exit_response(true, Some(tauri::RESTART_EXIT_CODE)),
            ExitResponse::LetItThrough
        );
    }

    #[test]
    fn the_first_exit_request_cleans_up_before_leaving() {
        assert_eq!(exit_response(false, None), ExitResponse::CleanUpFirst);
        assert_eq!(exit_response(false, Some(0)), ExitResponse::CleanUpFirst);
        // Restart still bypasses our cleanup, whether or not it has run.
        assert_eq!(
            exit_response(false, Some(tauri::RESTART_EXIT_CODE)),
            ExitResponse::LetItThrough
        );
    }

    #[test]
    fn graceful_exit_state_starts_cleanup_once_and_then_allows_exit() {
        let state = GracefulExitState::default();

        let actual = (
            state.try_start_cleanup(),
            state.try_start_cleanup(),
            state.is_complete(),
        );
        state.mark_complete();

        assert_eq!(
            (actual, state.is_complete()),
            ((true, false, false), true),
            "only one cleanup task may start before the final exit request is allowed"
        );
    }
}

#[cfg(test)]
mod vault_probe_tests {
    use super::vault_probe_report;

    #[cfg(not(feature = "smoke-vault-probe"))]
    #[test]
    fn the_vault_probe_report_is_a_noop_without_the_feature() {
        let dir = tempfile::tempdir().expect("temporary directory");
        let path = dir.path().join("probe.json");
        std::env::set_var("TERMINAL_VAULT_PROBE_RESULT", &path);
        let wrote = vault_probe_report("{\"phase\":\"create\"}".to_string());
        std::env::remove_var("TERMINAL_VAULT_PROBE_RESULT");
        assert!(!wrote, "production builds must not write probe results");
        assert!(!path.exists(), "production builds must not create the file");
    }

    #[cfg(feature = "smoke-vault-probe")]
    #[test]
    fn the_vault_probe_report_writes_only_to_the_configured_test_path() {
        let dir = tempfile::tempdir().expect("temporary directory");
        let path = dir.path().join("probe.json");
        std::env::set_var("TERMINAL_VAULT_PROBE_RESULT", &path);
        assert!(vault_probe_report("{\"phase\":\"create\"}".to_string()));
        std::env::remove_var("TERMINAL_VAULT_PROBE_RESULT");
        assert_eq!(
            std::fs::read_to_string(&path).expect("probe result"),
            "{\"phase\":\"create\"}"
        );
    }
}
