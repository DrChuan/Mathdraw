// Windows groups taskbar buttons by AppUserModelID rather than window title.
pub fn set_application_identity(identifier: &str) {
    #[cfg(windows)]
    {
        #[link(name = "shell32")]
        extern "system" {
            fn SetCurrentProcessExplicitAppUserModelID(id: *const u16) -> i32;
        }
        let identifier: Vec<u16> = identifier.encode_utf16().chain(Some(0)).collect();
        // The identifier is UTF-16, NUL terminated, and valid for this call.
        unsafe { SetCurrentProcessExplicitAppUserModelID(identifier.as_ptr()) };
    }
    #[cfg(not(windows))]
    let _ = identifier;
}
