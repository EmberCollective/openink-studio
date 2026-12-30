#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod text_rules;
mod commands;
mod clipboard;
mod project;
mod paper;
mod device;
mod glyphs;
mod inkfont_import;
mod inkfont;
mod inkfont_v1;
mod import;
mod job_timing;
#[cfg(feature = "private-gfont")]
use openink_gfont as legacy_font;
#[cfg(all(test, feature = "private-gfont"))]
#[path = "../../private/gfont/desktop_tests.rs"]
mod legacy_font_tests;
mod lined_text;
use openink_model as model;
mod positioning;
mod registration_profiles;
mod route_compare;
mod route_opt;
mod runtime_checks;
mod stroke_merge;
mod stroke_refine;
mod stroke_tip;
mod stroke_variation;
mod templates;
mod window_frame;

fn main() {
    if runtime_checks::run_if_requested() {
        return;
    }
    tauri::Builder::default()
        .setup(window_frame::setup)
        .plugin(tauri_plugin_dialog::init())
        .manage(commands::Backend::new())
        .invoke_handler({
            let public_handler: fn(tauri::ipc::Invoke) -> bool = tauri::generate_handler![
            project::save_project,
            project::open_project,
            project::startup_project_path,
            paper::paper_background,
            clipboard::clipboard_files,
            clipboard::clipboard_file_preview,
            registration_profiles::list_registration_profiles,
            registration_profiles::save_registration_profile,
            commands::device_command,
            commands::poll_device,
            commands::default_import_options,
            commands::private_gfont_available,
            commands::import_document,
            commands::import_comparison,
            commands::pdf_page_count,
            commands::pdf_background_page,
            commands::font_document,
            lined_text::lined_text_document,
            commands::generate_gcode,
            commands::optimize_document,
            commands::compare_routes,
            commands::export_document,
            commands::export_gcode,
            commands::list_templates,
            commands::save_template,
            commands::delete_template,
            commands::list_fonts,
            inkfont_import::inkfont_recognize,
            inkfont_import::inkfont_preview_page,
            inkfont_import::inkfont_refit,
            commands::import_template,
            commands::export_template,
            commands::import_font_rules,
            commands::export_font_rules,
            commands::list_glyph_fonts,
            commands::save_glyph,
            commands::glyph_font_document,
            inkfont::inkfont_variants, inkfont::inkfont_change, inkfont::inkfont_forget_undo,
            inkfont::inkfont_import_summary,
            inkfont::inkfont_list, inkfont::inkfont_load, inkfont::inkfont_save,
            inkfont::inkfont_import, inkfont::inkfont_export, inkfont::inkfont_delete,
            inkfont::inkfont_normalize_baseline, inkfont::inkfont_convert_legacy
            ];
            #[cfg(feature = "private-gfont")]
            let private_handler: fn(tauri::ipc::Invoke) -> bool = tauri::generate_handler![commands::list_legacy_fonts, commands::import_legacy_fonts, commands::delete_legacy_font, commands::legacy_font_document];
            move |invoke: tauri::ipc::Invoke| {
                #[cfg(feature = "private-gfont")]
                if matches!(invoke.message.command(), "list_legacy_fonts" | "import_legacy_fonts" | "delete_legacy_font" | "legacy_font_document") {
                    return private_handler(invoke);
                }
                public_handler(invoke)
            }
        })
        .run(tauri::generate_context!())
        .expect("Unable to launch OpenInk Studio");
}
