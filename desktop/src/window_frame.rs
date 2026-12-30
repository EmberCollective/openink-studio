//! Clip the outer surface, including the WebView, without changing its layout or hit testing.

pub fn setup(_app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(any(target_os = "macos", windows))]
    if let Some(window) = tauri::Manager::get_webview_window(_app, "main") {
        install(window);
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn install(window: tauri::WebviewWindow) {
    use objc2_app_kit::{NSColor, NSWindow, NSWindowStyleMask};
    use tauri::WindowEvent;

    let main = window.clone();
    let update = move || {
        let Ok(handle) = main.ns_window() else { return };
        // SAFETY: Tauri setup and native window events run on the AppKit main thread.
        // Borrow the current NSWindow only for this callback, never across events.
        let native = unsafe { &*handle.cast::<NSWindow>() };
        let Some(view) = native.contentView() else {
            return;
        };
        if !view.wantsLayer() {
            view.setWantsLayer(true);
        }
        let Some(layer) = view.layer() else { return };
        let fullscreen = native.styleMask().contains(NSWindowStyleMask::FullScreen);
        let radius = if fullscreen || main.is_maximized().unwrap_or(false) {
            0.0
        } else {
            14.0
        };
        if layer.cornerRadius() != radius {
            native.setOpaque(radius == 0.0);
            native.setBackgroundColor(Some(&NSColor::clearColor()));
            layer.setCornerRadius(radius);
            layer.setMasksToBounds(radius > 0.0);
            native.invalidateShadow();
        }
    };
    update();
    window.on_window_event(move |event| {
        if matches!(
            event,
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
        ) {
            update();
        }
    });
}

#[cfg(windows)]
fn install(window: tauri::WebviewWindow) {
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    };

    let Ok(hwnd) = window.hwnd() else { return };
    // Windows 11 owns the radius and switches to square corners for maximized/snapped
    // windows. Older DWM versions reject this hint and retain their standard frame.
    let preference = DWMWCP_ROUND;
    // SAFETY: the live HWND and the typed preference are valid for this synchronous call.
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            std::ptr::from_ref(&preference).cast(),
            std::mem::size_of_val(&preference) as u32,
        );
    }
}
