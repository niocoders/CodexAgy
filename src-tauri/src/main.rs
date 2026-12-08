#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().any(|a| a == "--mcp-computer-use") {
        codex_agy_lib::run_computer_use_mcp_stdio();
        return;
    }
    codex_agy_lib::run();
}
