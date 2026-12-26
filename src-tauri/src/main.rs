//! Binary entry point for the LiteClient desktop application.
//!
//! Suppresses the Windows console window in release builds and delegates
//! application startup to [`liteclient_lib::run`].

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    liteclient_lib::run();
}
