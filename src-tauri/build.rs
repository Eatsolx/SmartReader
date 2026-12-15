use std::{env, path::PathBuf, process::Command};

fn build_glass() {
    println!("cargo:rerun-if-changed=native/Glass.swift");
    println!("cargo:rerun-if-env-changed=DEVELOPER_DIR");
    let sdk = Command::new("xcrun")
        .args(["--sdk", "macosx", "--show-sdk-version"])
        .output()
        .expect("macOS SDK");
    let version = String::from_utf8_lossy(&sdk.stdout);
    if version
        .split('.')
        .next()
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(0)
        < 26
    {
        println!("cargo:warning=Build with the macOS 26 SDK to enable SwiftUI glass");
        return;
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let arch = match env::var("CARGO_CFG_TARGET_ARCH").unwrap().as_str() {
        "aarch64" => "arm64",
        "x86_64" => "x86_64",
        _ => return,
    };
    let mut swift = Command::new("xcrun");
    swift.args([
        "--sdk",
        "macosx",
        "swiftc",
        "-target",
        &format!("{arch}-apple-macosx15.0"),
        "-parse-as-library",
        "-emit-library",
        "-static",
        "-module-name",
        "ReaderGlass",
    ]);
    if env::var("PROFILE").as_deref() == Ok("release") {
        swift.arg("-O");
    }
    assert!(
        swift
            .args(["native/Glass.swift", "-o"])
            .arg(out.join("libReaderGlass.a"))
            .status()
            .expect("swiftc")
            .success(),
        "SwiftUI glass build failed"
    );
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-search=native=/usr/lib/swift");
    println!("cargo:rustc-link-lib=static=ReaderGlass");
    println!("cargo:rustc-cfg=swift_glass");
}

fn main() {
    println!("cargo:rustc-check-cfg=cfg(swift_glass)");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        build_glass();
        cc::Build::new()
            .file("native/window_chrome.m")
            .file("native/document_picker.m")
            .file("native/document_preparation.m")
            .file("native/keyboard_shortcuts.m")
            .flag("-fobjc-arc")
            .compile("smartreader_chrome");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=UniformTypeIdentifiers");
        println!("cargo:rerun-if-changed=native/window_chrome.m");
        println!("cargo:rerun-if-changed=native/document_picker.m");
        println!("cargo:rerun-if-changed=native/document_preparation.m");
        println!("cargo:rerun-if-changed=native/keyboard_shortcuts.m");
        if std::env::var_os("CARGO_FEATURE_DESKTOP_SMOKE").is_some()
            && std::env::var("PROFILE").as_deref() == Ok("debug")
        {
            cc::Build::new()
                .cpp(true)
                .std("c++17")
                .file("../tests/native/desktop_smoke.mm")
                .flag("-fobjc-arc")
                .compile("smartreader_desktop_smoke");
            println!("cargo:rustc-link-lib=framework=WebKit");
            println!("cargo:rustc-link-lib=framework=ScreenCaptureKit");
            println!("cargo:rerun-if-changed=../tests/native/desktop_smoke.mm");
            println!("cargo:rerun-if-changed=../tests/native/desktop_smoke_script.inc");
            println!("cargo:rerun-if-changed=../tests/native/live_ai_smoke_script.inc");
            println!("cargo:rerun-if-changed=../tests/native/library_smoke_script.inc");
        }
    }
    tauri_build::build();
}
