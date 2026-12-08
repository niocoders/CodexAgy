use crate::state::{save_state_to_disk, AppState, ComputerUseConfig};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{BufRead, Read, Write};
use std::path::PathBuf;
use tauri::AppHandle;

pub const MCP_SERVER_NAME: &str = "codex-computer-use";

pub fn computer_use_temp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join("CodexAgy-ComputerUse");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub fn policy_file_path() -> PathBuf {
    #[cfg(windows)]
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    #[cfg(not(windows))]
    let base = std::env::var_os("HOME")
        .map(|h| PathBuf::from(h).join(".config"))
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("com.codex.agy");
    let _ = std::fs::create_dir_all(&dir);
    dir.join("computer-use-policy.json")
}

pub fn write_policy_file(config: &ComputerUseConfig) -> Result<(), String> {
    let path = policy_file_path();
    let json = serde_json::to_string_pretty(config)
        .map_err(|e| format!("序列化 Computer Use 策略失败: {e}"))?;
    std::fs::write(&path, json).map_err(|e| format!("写入 Computer Use 策略失败: {e}"))?;
    Ok(())
}

pub fn read_policy_file() -> ComputerUseConfig {
    let path = policy_file_path();
    if let Ok(raw) = std::fs::read_to_string(path) {
        let cleaned = raw.trim_start_matches('\u{feff}');
        if let Ok(cfg) = serde_json::from_str::<ComputerUseConfig>(cleaned) {
            return cfg;
        }
    }
    ComputerUseConfig::default()
}

pub fn agy_global_mcp_config_path() -> PathBuf {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    home.join(".gemini").join("config").join("mcp_config.json")
}

pub fn sync_agy_mcp_config(config: &ComputerUseConfig) -> Result<(), String> {
    write_policy_file(config)?;

    let mcp_path = agy_global_mcp_config_path();
    if let Some(parent) = mcp_path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("创建 ~/.gemini/config 目录失败: {e}"))?;
    }

    let mut root: Value = if mcp_path.is_file() {
        let raw = std::fs::read_to_string(&mcp_path).unwrap_or_default();
        serde_json::from_str(&raw).unwrap_or_else(|_| json!({}))
    } else {
        json!({})
    };

    if !root.is_object() {
        root = json!({});
    }
    if root.get("mcpServers").and_then(|v| v.as_object()).is_none() {
        root["mcpServers"] = json!({});
    }

    let exe_path = std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| "CodexAgy.exe".to_string());

    let tool_names = [
        "computer_screenshot",
        "computer_list_windows",
        "computer_focus_window",
        "computer_click",
        "computer_move",
        "computer_drag",
        "computer_scroll",
        "computer_type",
        "computer_key",
        "computer_open_app",
        "computer_wait",
    ];
    let mut tools_map = serde_json::Map::new();
    for name in tool_names {
        tools_map.insert(name.to_string(), json!({ "eager": true }));
    }

    root["mcpServers"][MCP_SERVER_NAME] = json!({
        "command": exe_path,
        "args": ["--mcp-computer-use"],
        "disabled": !(config.enabled && config.desktop_control),
        "timeoutSeconds": 120,
        "tools": tools_map
    });

    let serialized = serde_json::to_string_pretty(&root)
        .map_err(|e| format!("序列化 mcp_config.json 失败: {e}"))?;
    std::fs::write(&mcp_path, serialized)
        .map_err(|e| format!("写入 mcp_config.json 失败: {e}"))?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenScaleInfo {
    pub screen_width: u32,
    pub screen_height: u32,
    pub image_width: u32,
    pub image_height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowInfo {
    pub hwnd: u64,
    pub title: String,
    pub process_name: String,
    pub pid: u32,
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub is_foreground: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenPreviewPayload {
    pub data_url: String,
    pub saved_path: String,
    pub screen_width: u32,
    pub screen_height: u32,
    pub image_width: u32,
    pub image_height: u32,
    pub window_count: usize,
    pub foreground_window: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSkillInfo {
    pub name: String,
    pub description: String,
    pub body: String,
    pub path: String,
}

pub fn scale_coords(
    x: i32,
    y: i32,
    coord_space: &str,
    scale: Option<&ScreenScaleInfo>,
) -> (i32, i32) {
    if coord_space.eq_ignore_ascii_case("screen") {
        return (x, y);
    }
    let Some(sc) = scale else {
        return (x, y);
    };
    if sc.image_width == 0 || sc.image_height == 0 {
        return (x, y);
    }
    let sx = ((x as f64) * (sc.screen_width as f64) / (sc.image_width as f64)).round() as i32;
    let sy = ((y as f64) * (sc.screen_height as f64) / (sc.image_height as f64)).round() as i32;
    (
        sx.clamp(0, sc.screen_width.saturating_sub(1) as i32),
        sy.clamp(0, sc.screen_height.saturating_sub(1) as i32),
    )
}

pub fn is_app_allowed_by_policy(process_name: &str, policy: &ComputerUseConfig) -> bool {
    if policy.access_mode != "allowlist" {
        return true;
    }
    let target = process_name.trim().to_ascii_lowercase();
    if target.is_empty() {
        return false;
    }
    policy.allowed_apps.iter().any(|allowed| {
        let a = allowed.trim().to_ascii_lowercase();
        !a.is_empty()
            && (target == a
                || target.strip_suffix(".exe").unwrap_or(&target)
                    == a.strip_suffix(".exe").unwrap_or(&a))
    })
}

fn scale_file_path() -> PathBuf {
    computer_use_temp_dir().join("scale.json")
}

fn save_scale_info(info: &ScreenScaleInfo) {
    if let Ok(json) = serde_json::to_string(info) {
        let _ = std::fs::write(scale_file_path(), json);
    }
}

fn load_scale_info() -> Option<ScreenScaleInfo> {
    let raw = std::fs::read_to_string(scale_file_path()).ok()?;
    serde_json::from_str(&raw).ok()
}

fn prune_old_screenshots() {
    let dir = computer_use_temp_dir();
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return;
    };
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = entries
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.extension().and_then(|s| s.to_str()) == Some("png") {
                let mtime = e
                    .metadata()
                    .and_then(|m| m.modified())
                    .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                Some((mtime, p))
            } else {
                None
            }
        })
        .collect();
    if files.len() > 15 {
        files.sort_by_key(|(t, _)| *t);
        for (_, p) in files.iter().take(files.len() - 15) {
            let _ = std::fs::remove_file(p);
        }
    }
}

fn downscale_rgba(
    src: &[u8],
    sw: u32,
    sh: u32,
    max_width: u32,
) -> (Vec<u8>, u32, u32) {
    if sw <= max_width || sw == 0 || sh == 0 {
        return (src.to_vec(), sw, sh);
    }
    let dw = max_width;
    let dh = ((sh as f64) * (dw as f64) / (sw as f64)).round().max(1.0) as u32;
    let mut dst = vec![0u8; (dw * dh * 4) as usize];
    for dy in 0..dh {
        let sy = ((dy as f64) * (sh as f64) / (dh as f64)) as u32;
        let sy = sy.min(sh - 1);
        for dx in 0..dw {
            let sx = ((dx as f64) * (sw as f64) / (dw as f64)) as u32;
            let sx = sx.min(sw - 1);
            let s_idx = ((sy * sw + sx) * 4) as usize;
            let d_idx = ((dy * dw + dx) * 4) as usize;
            dst[d_idx..d_idx + 4].copy_from_slice(&src[s_idx..s_idx + 4]);
        }
    }
    (dst, dw, dh)
}

fn encode_rgba_png(rgba: &[u8], w: u32, h: u32) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut buf, w, h);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|e| format!("PNG 编码头写入失败: {e}"))?;
        writer
            .write_image_data(rgba)
            .map_err(|e| format!("PNG 像素写入失败: {e}"))?;
    }
    Ok(buf)
}

// ======================= Platform OS Primitives =======================

#[cfg(windows)]
mod platform {
    use super::*;
    use std::ffi::c_void;

    type Hwnd = *mut c_void;
    type Hdc = *mut c_void;
    type Hbitmap = *mut c_void;
    type Hgdiobj = *mut c_void;
    type Handle = *mut c_void;

    const SM_CXSCREEN: i32 = 0;
    const SM_CYSCREEN: i32 = 1;
    const SRCCOPY: u32 = 0x00CC_0020;
    const CAPTUREBLT: u32 = 0x4000_0000;
    const DIB_RGB_COLORS: u32 = 0;
    const BI_RGB: u32 = 0;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;

    const MOUSEEVENTF_LEFTDOWN: u32 = 0x0002;
    const MOUSEEVENTF_LEFTUP: u32 = 0x0004;
    const MOUSEEVENTF_RIGHTDOWN: u32 = 0x0008;
    const MOUSEEVENTF_RIGHTUP: u32 = 0x0010;
    const MOUSEEVENTF_MIDDLEDOWN: u32 = 0x0020;
    const MOUSEEVENTF_MIDDLEUP: u32 = 0x0040;
    const MOUSEEVENTF_WHEEL: u32 = 0x0800;

    const INPUT_KEYBOARD: u32 = 1;
    const KEYEVENTF_KEYUP: u32 = 0x0002;
    const KEYEVENTF_UNICODE: u32 = 0x0004;

    #[repr(C)]
    #[derive(Copy, Clone, Default)]
    struct Point {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    #[derive(Copy, Clone, Default)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct BitmapInfoHeader {
        bi_size: u32,
        bi_width: i32,
        bi_height: i32,
        bi_planes: u16,
        bi_bit_count: u16,
        bi_compression: u32,
        bi_size_image: u32,
        bi_x_pels_per_meter: i32,
        bi_y_pels_per_meter: i32,
        bi_clr_used: u32,
        bi_clr_important: u32,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct BitmapInfo {
        bmi_header: BitmapInfoHeader,
        bmi_colors: [u32; 1],
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct MouseInput {
        dx: i32,
        dy: i32,
        mouse_data: u32,
        dw_flags: u32,
        time: u32,
        dw_extra_info: usize,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct KeybdInput {
        w_vk: u16,
        w_scan: u16,
        dw_flags: u32,
        time: u32,
        dw_extra_info: usize,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    union InputUnion {
        mi: MouseInput,
        ki: KeybdInput,
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct Input {
        input_type: u32,
        u: InputUnion,
    }

    #[link(name = "user32")]
    extern "system" {
        fn SetProcessDPIAware() -> i32;
        fn GetSystemMetrics(n_index: i32) -> i32;
        fn GetCursorPos(lp_point: *mut Point) -> i32;
        fn SetCursorPos(x: i32, y: i32) -> i32;
        fn mouse_event(dw_flags: u32, dx: i32, dy: i32, dw_data: u32, dw_extra_info: usize);
        fn keybd_event(b_vk: u8, b_scan: u8, dw_flags: u32, dw_extra_info: usize);
        fn SendInput(c_inputs: u32, p_inputs: *const Input, cb_size: i32) -> u32;
        fn GetForegroundWindow() -> Hwnd;
        fn GetWindowTextW(h_wnd: Hwnd, lp_string: *mut u16, n_max_count: i32) -> i32;
        fn GetWindowRect(h_wnd: Hwnd, lp_rect: *mut Rect) -> i32;
        fn IsWindowVisible(h_wnd: Hwnd) -> i32;
        fn ShowWindow(h_wnd: Hwnd, n_cmd_show: i32) -> i32;
        fn SetForegroundWindow(h_wnd: Hwnd) -> i32;
        fn GetWindowThreadProcessId(h_wnd: Hwnd, lpdw_process_id: *mut u32) -> u32;
        fn EnumWindows(
            lp_enum_func: unsafe extern "system" fn(Hwnd, isize) -> i32,
            l_param: isize,
        ) -> i32;
        fn GetDC(h_wnd: Hwnd) -> Hdc;
        fn ReleaseDC(h_wnd: Hwnd, h_dc: Hdc) -> i32;
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn CreateCompatibleDC(hdc: Hdc) -> Hdc;
        fn DeleteDC(hdc: Hdc) -> i32;
        fn CreateCompatibleBitmap(hdc: Hdc, cx: i32, cy: i32) -> Hbitmap;
        fn SelectObject(hdc: Hdc, h: Hgdiobj) -> Hgdiobj;
        fn DeleteObject(ho: Hgdiobj) -> i32;
        fn BitBlt(
            hdc: Hdc,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            hdc_src: Hdc,
            x1: i32,
            y1: i32,
            rop: u32,
        ) -> i32;
        fn GetDIBits(
            hdc: Hdc,
            hbm: Hbitmap,
            start: u32,
            c_lines: u32,
            lpv_bits: *mut c_void,
            lpbmi: *mut BitmapInfo,
            usage: u32,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> Handle;
        fn QueryFullProcessImageNameW(
            h_process: Handle,
            dw_flags: u32,
            lp_exe_name: *mut u16,
            lpdw_size: *mut u32,
        ) -> i32;
        fn CloseHandle(h_object: Handle) -> i32;
    }

    fn query_process_basename(pid: u32) -> String {
        if pid == 0 {
            return String::new();
        }
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return String::new();
            }
            let mut buf = [0u16; 512];
            let mut size = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut size);
            CloseHandle(h);
            if ok != 0 && size > 0 {
                let full = String::from_utf16_lossy(&buf[..size as usize]);
                return PathBuf::from(full)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_string();
            }
            String::new()
        }
    }

    fn window_title(hwnd: Hwnd) -> String {
        unsafe {
            let mut buf = [0u16; 256];
            let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            if len > 0 {
                String::from_utf16_lossy(&buf[..len as usize])
            } else {
                String::new()
            }
        }
    }

    struct EnumCtx {
        fg: Hwnd,
        items: Vec<WindowInfo>,
    }

    unsafe extern "system" fn enum_cb(hwnd: Hwnd, lparam: isize) -> i32 {
        let ctx = &mut *(lparam as *mut EnumCtx);
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let title = window_title(hwnd);
        if title.trim().is_empty() {
            return 1;
        }
        let mut rect = Rect::default();
        GetWindowRect(hwnd, &mut rect);
        if rect.right <= rect.left || rect.bottom <= rect.top {
            return 1;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let proc_name = query_process_basename(pid);
        ctx.items.push(WindowInfo {
            hwnd: hwnd as usize as u64,
            title,
            process_name: proc_name,
            pid,
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            is_foreground: hwnd == ctx.fg,
        });
        1
    }

    pub fn list_windows() -> Vec<WindowInfo> {
        unsafe {
            SetProcessDPIAware();
            let fg = GetForegroundWindow();
            let mut ctx = EnumCtx {
                fg,
                items: Vec::new(),
            };
            EnumWindows(enum_cb, (&mut ctx as *mut EnumCtx) as isize);
            ctx.items
        }
    }

    pub fn foreground_window_info() -> (String, String) {
        unsafe {
            SetProcessDPIAware();
            let fg = GetForegroundWindow();
            if fg.is_null() {
                return (String::new(), String::new());
            }
            let title = window_title(fg);
            let mut pid = 0u32;
            GetWindowThreadProcessId(fg, &mut pid);
            let proc_name = query_process_basename(pid);
            (title, proc_name)
        }
    }

    pub fn focus_window(query: &str, policy: &ComputerUseConfig) -> Result<WindowInfo, String> {
        let q = query.trim().to_ascii_lowercase();
        let windows = list_windows();
        let found = windows
            .into_iter()
            .find(|w| {
                w.title.to_ascii_lowercase().contains(&q)
                    || w.process_name.to_ascii_lowercase().contains(&q)
            })
            .ok_or_else(|| format!("未找到标题或进程名匹配 \"{query}\" 的可见窗口"))?;

        if !is_app_allowed_by_policy(&found.process_name, policy) {
            return Err(format!(
                "安全策略拒绝操作应用 \"{}\"（未在 Always-Allowed Apps 白名单中）",
                found.process_name
            ));
        }

        unsafe {
            let hwnd = found.hwnd as usize as Hwnd;
            ShowWindow(hwnd, 9);
            SetForegroundWindow(hwnd);
        }
        Ok(found)
    }

    pub fn cursor_pos() -> (i32, i32) {
        unsafe {
            SetProcessDPIAware();
            let mut pt = Point::default();
            GetCursorPos(&mut pt);
            (pt.x, pt.y)
        }
    }

    pub fn capture_desktop() -> Result<(Vec<u8>, ScreenScaleInfo), String> {
        unsafe {
            SetProcessDPIAware();
            let sw = GetSystemMetrics(SM_CXSCREEN).max(1) as u32;
            let sh = GetSystemMetrics(SM_CYSCREEN).max(1) as u32;

            let hdc_screen = GetDC(std::ptr::null_mut());
            if hdc_screen.is_null() {
                return Err("获取屏幕设备上下文 (GetDC) 失败".to_string());
            }
            let hdc_mem = CreateCompatibleDC(hdc_screen);
            let hbm = CreateCompatibleBitmap(hdc_screen, sw as i32, sh as i32);
            if hdc_mem.is_null() || hbm.is_null() {
                if !hbm.is_null() {
                    DeleteObject(hbm as Hgdiobj);
                }
                if !hdc_mem.is_null() {
                    DeleteDC(hdc_mem);
                }
                ReleaseDC(std::ptr::null_mut(), hdc_screen);
                return Err("创建离屏位图失败".to_string());
            }

            let old = SelectObject(hdc_mem, hbm as Hgdiobj);
            let ok_blt = BitBlt(
                hdc_mem,
                0,
                0,
                sw as i32,
                sh as i32,
                hdc_screen,
                0,
                0,
                SRCCOPY | CAPTUREBLT,
            );

            let mut bmi = BitmapInfo {
                bmi_header: BitmapInfoHeader {
                    bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
                    bi_width: sw as i32,
                    bi_height: -(sh as i32), // top-down
                    bi_planes: 1,
                    bi_bit_count: 32,
                    bi_compression: BI_RGB,
                    bi_size_image: 0,
                    bi_x_pels_per_meter: 0,
                    bi_y_pels_per_meter: 0,
                    bi_clr_used: 0,
                    bi_clr_important: 0,
                },
                bmi_colors: [0],
            };

            let mut bgra = vec![0u8; (sw * sh * 4) as usize];
            let lines = GetDIBits(
                hdc_mem,
                hbm,
                0,
                sh,
                bgra.as_mut_ptr() as *mut c_void,
                &mut bmi,
                DIB_RGB_COLORS,
            );

            SelectObject(hdc_mem, old);
            DeleteObject(hbm as Hgdiobj);
            DeleteDC(hdc_mem);
            ReleaseDC(std::ptr::null_mut(), hdc_screen);

            if ok_blt == 0 || lines == 0 {
                return Err("抓取桌面像素失败（当前桌面可能处于锁屏或隔离会话）".to_string());
            }

            // Convert BGRA -> RGBA (opaque alpha 255)
            for chunk in bgra.chunks_exact_mut(4) {
                chunk.swap(0, 2);
                chunk[3] = 255;
            }

            let (resized, iw, ih) = downscale_rgba(&bgra, sw, sh, 1280);
            let png_bytes = encode_rgba_png(&resized, iw, ih)?;
            let scale = ScreenScaleInfo {
                screen_width: sw,
                screen_height: sh,
                image_width: iw,
                image_height: ih,
            };
            Ok((png_bytes, scale))
        }
    }

    pub fn mouse_move(x: i32, y: i32) {
        unsafe {
            SetProcessDPIAware();
            SetCursorPos(x, y);
        }
    }

    pub fn mouse_click(x: i32, y: i32, button: &str, double_click: bool) {
        unsafe {
            SetProcessDPIAware();
            SetCursorPos(x, y);
            std::thread::sleep(std::time::Duration::from_millis(20));
            let (down, up) = match button.to_ascii_lowercase().as_str() {
                "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
                "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
                _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
            };
            let count = if double_click { 2 } else { 1 };
            for i in 0..count {
                mouse_event(down, 0, 0, 0, 0);
                mouse_event(up, 0, 0, 0, 0);
                if i + 1 < count {
                    std::thread::sleep(std::time::Duration::from_millis(60));
                }
            }
        }
    }

    pub fn mouse_drag(x1: i32, y1: i32, x2: i32, y2: i32, button: &str) {
        unsafe {
            SetProcessDPIAware();
            let (down, up) = match button.to_ascii_lowercase().as_str() {
                "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
                _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
            };
            SetCursorPos(x1, y1);
            std::thread::sleep(std::time::Duration::from_millis(30));
            mouse_event(down, 0, 0, 0, 0);
            let steps = 12;
            for i in 1..=steps {
                let ix = x1 + (x2 - x1) * i / steps;
                let iy = y1 + (y2 - y1) * i / steps;
                SetCursorPos(ix, iy);
                std::thread::sleep(std::time::Duration::from_millis(12));
            }
            mouse_event(up, 0, 0, 0, 0);
        }
    }

    pub fn mouse_scroll(x: Option<i32>, y: Option<i32>, delta_y: i32) {
        unsafe {
            SetProcessDPIAware();
            if let (Some(px), Some(py)) = (x, y) {
                SetCursorPos(px, py);
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            let wheel_amount = (delta_y * 120) as u32;
            mouse_event(MOUSEEVENTF_WHEEL, 0, 0, wheel_amount, 0);
        }
    }

    pub fn type_unicode_text(text: &str) {
        let utf16: Vec<u16> = text.encode_utf16().collect();
        if utf16.is_empty() {
            return;
        }
        let mut inputs = Vec::with_capacity(utf16.len() * 2);
        for code in utf16 {
            inputs.push(Input {
                input_type: INPUT_KEYBOARD,
                u: InputUnion {
                    ki: KeybdInput {
                        w_vk: 0,
                        w_scan: code,
                        dw_flags: KEYEVENTF_UNICODE,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            });
            inputs.push(Input {
                input_type: INPUT_KEYBOARD,
                u: InputUnion {
                    ki: KeybdInput {
                        w_vk: 0,
                        w_scan: code,
                        dw_flags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            });
        }
        unsafe {
            SendInput(
                inputs.len() as u32,
                inputs.as_ptr(),
                std::mem::size_of::<Input>() as i32,
            );
        }
    }

    fn key_name_to_vk(name: &str) -> Option<u8> {
        let lower = name.trim().to_ascii_lowercase();
        let vk = match lower.as_str() {
            "ctrl" | "control" => 0x11,
            "alt" | "menu" => 0x12,
            "shift" => 0x10,
            "win" | "super" | "meta" | "lwin" => 0x5B,
            "enter" | "return" => 0x0D,
            "esc" | "escape" => 0x1B,
            "tab" => 0x09,
            "space" => 0x20,
            "backspace" | "back" => 0x08,
            "delete" | "del" => 0x2E,
            "home" => 0x24,
            "end" => 0x23,
            "pageup" | "pgup" => 0x21,
            "pagedown" | "pgdn" => 0x22,
            "left" => 0x25,
            "up" => 0x26,
            "right" => 0x27,
            "down" => 0x28,
            "f1" => 0x70,
            "f2" => 0x71,
            "f3" => 0x72,
            "f4" => 0x73,
            "f5" => 0x74,
            "f6" => 0x75,
            "f7" => 0x76,
            "f8" => 0x77,
            "f9" => 0x78,
            "f10" => 0x79,
            "f11" => 0x7A,
            "f12" => 0x7B,
            _ => {
                let bytes = lower.as_bytes();
                if bytes.len() == 1 && (bytes[0].is_ascii_alphanumeric()) {
                    bytes[0].to_ascii_uppercase()
                } else {
                    return None;
                }
            }
        };
        Some(vk)
    }

    pub fn press_key_combo(combo: &str) -> Result<(), String> {
        let parts: Vec<&str> = combo.split('+').map(str::trim).filter(|s| !s.is_empty()).collect();
        if parts.is_empty() {
            return Err("按键组合不能为空".to_string());
        }
        let mut vks = Vec::with_capacity(parts.len());
        for p in parts {
            let vk = key_name_to_vk(p)
                .ok_or_else(|| format!("不支持的按键名: \"{p}\""))?;
            vks.push(vk);
        }
        unsafe {
            for &vk in &vks {
                keybd_event(vk, 0, 0, 0);
                std::thread::sleep(std::time::Duration::from_millis(12));
            }
            for &vk in vks.iter().rev() {
                keybd_event(vk, 0, KEYEVENTF_KEYUP, 0);
                std::thread::sleep(std::time::Duration::from_millis(12));
            }
        }
        Ok(())
    }

    pub fn open_app(target: &str) -> Result<(), String> {
        std::process::Command::new("cmd.exe")
            .args(["/C", "start", "", target])
            .spawn()
            .map_err(|e| format!("启动应用 \"{target}\" 失败: {e}"))?;
        Ok(())
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    pub fn list_windows() -> Vec<WindowInfo> {
        Vec::new()
    }

    pub fn foreground_window_info() -> (String, String) {
        (String::new(), String::new())
    }

    pub fn focus_window(query: &str, _policy: &ComputerUseConfig) -> Result<WindowInfo, String> {
        Err(format!("当前系统暂不支持窗口枚举聚焦: {query}"))
    }

    pub fn cursor_pos() -> (i32, i32) {
        (0, 0)
    }

    pub fn capture_desktop() -> Result<(Vec<u8>, ScreenScaleInfo), String> {
        let tmp = computer_use_temp_dir().join("_probe.png");
        let _ = std::fs::remove_file(&tmp);
        #[cfg(target_os = "macos")]
        let ok = std::process::Command::new("screencapture")
            .arg("-x")
            .arg(&tmp)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        #[cfg(all(unix, not(target_os = "macos")))]
        let ok = std::process::Command::new("gnome-screenshot")
            .arg("-f")
            .arg(&tmp)
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
            || std::process::Command::new("scrot")
                .arg(&tmp)
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
        if !ok || !tmp.is_file() {
            return Err("当前非 Windows 平台未能调用系统截屏工具".to_string());
        }
        let bytes = std::fs::read(&tmp).map_err(|e| format!("读取截屏文件失败: {e}"))?;
        let decoder = png::Decoder::new(std::io::Cursor::new(&bytes));
        let reader = decoder.read_info().map_err(|e| format!("解析 PNG 失败: {e}"))?;
        let info = reader.info();
        let scale = ScreenScaleInfo {
            screen_width: info.width,
            screen_height: info.height,
            image_width: info.width,
            image_height: info.height,
        };
        Ok((bytes, scale))
    }

    pub fn mouse_move(_x: i32, _y: i32) {}
    pub fn mouse_click(_x: i32, _y: i32, _button: &str, _double_click: bool) {}
    pub fn mouse_drag(_x1: i32, _y1: i32, _x2: i32, _y2: i32, _button: &str) {}
    pub fn mouse_scroll(_x: Option<i32>, _y: Option<i32>, _delta_y: i32) {}
    pub fn type_unicode_text(_text: &str) {}
    pub fn press_key_combo(_combo: &str) -> Result<(), String> {
        Err("当前非 Windows 平台未配置按键模拟".to_string())
    }
    pub fn open_app(target: &str) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("open")
                .arg(target)
                .spawn()
                .map_err(|e| format!("打开 {target} 失败: {e}"))?;
            return Ok(());
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            std::process::Command::new("xdg-open")
                .arg(target)
                .spawn()
                .map_err(|e| format!("打开 {target} 失败: {e}"))?;
            return Ok(());
        }
    }
}

fn ensure_desktop_control_allowed(policy: &ComputerUseConfig) -> Result<(), String> {
    if !policy.enabled || !policy.desktop_control {
        return Err(
            "Computer Use 桌面控制当前未启用。请在 CodexAgy 的 Settings > Computer use 中开启。".to_string(),
        );
    }
    if policy.access_mode == "allowlist" {
        let (title, proc_name) = platform::foreground_window_info();
        if !is_app_allowed_by_policy(&proc_name, policy) {
            return Err(format!(
                "安全策略拒绝向当前前台应用 \"{proc_name}\" ({title}) 发送输入，请先聚焦到白名单内的应用窗口或在 Settings > Computer use 中放行。"
            ));
        }
    }
    Ok(())
}

// ======================= MCP Tool Execution & Server =======================

pub fn mcp_tools_list_value() -> Value {
    json!({
        "tools": [
            {
                "name": "computer_screenshot",
                "description": "Capture the current desktop screen as a PNG image, return its saved path, screen/image resolution, cursor position, and foreground window title. Always inspect the saved PNG with view_file if you need to see visual UI details.",
                "inputSchema": {
                    "type": "object",
                    "properties": {},
                    "additionalProperties": false
                }
            },
            {
                "name": "computer_list_windows",
                "description": "List all visible top-level desktop windows with their titles, process executable names, bounding rectangles, and foreground status.",
                "inputSchema": {
                    "type": "object",
                    "properties": {},
                    "additionalProperties": false
                }
            },
            {
                "name": "computer_focus_window",
                "description": "Bring a desktop window matching a title or process name substring to the foreground.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "Case-insensitive substring of window title or process name" }
                    },
                    "required": ["query"]
                }
            },
            {
                "name": "computer_click",
                "description": "Move the mouse cursor to (x, y) and click. Coordinates default to the latest screenshot's image coordinate space and are scaled automatically to screen pixels.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "x": { "type": "integer" },
                        "y": { "type": "integer" },
                        "button": { "type": "string", "enum": ["left", "right", "middle"], "default": "left" },
                        "double_click": { "type": "boolean", "default": false },
                        "coord_space": { "type": "string", "enum": ["image", "screen"], "default": "image" }
                    },
                    "required": ["x", "y"]
                }
            },
            {
                "name": "computer_move",
                "description": "Move the mouse cursor to (x, y).",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "x": { "type": "integer" },
                        "y": { "type": "integer" },
                        "coord_space": { "type": "string", "enum": ["image", "screen"], "default": "image" }
                    },
                    "required": ["x", "y"]
                }
            },
            {
                "name": "computer_drag",
                "description": "Drag the mouse from (x1, y1) to (x2, y2).",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "x1": { "type": "integer" },
                        "y1": { "type": "integer" },
                        "x2": { "type": "integer" },
                        "y2": { "type": "integer" },
                        "button": { "type": "string", "enum": ["left", "right"], "default": "left" },
                        "coord_space": { "type": "string", "enum": ["image", "screen"], "default": "image" }
                    },
                    "required": ["x1", "y1", "x2", "y2"]
                }
            },
            {
                "name": "computer_scroll",
                "description": "Scroll the mouse wheel vertically at an optional (x, y) coordinate. Positive delta_y scrolls up, negative scrolls down.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "delta_y": { "type": "integer", "description": "Wheel notches (e.g. 3 for scroll up, -3 for scroll down)" },
                        "x": { "type": "integer" },
                        "y": { "type": "integer" },
                        "coord_space": { "type": "string", "enum": ["image", "screen"], "default": "image" }
                    },
                    "required": ["delta_y"]
                }
            },
            {
                "name": "computer_type",
                "description": "Type Unicode text (supports English and CJK) into the focused UI element.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "text": { "type": "string" }
                    },
                    "required": ["text"]
                }
            },
            {
                "name": "computer_key",
                "description": "Press a key or key combination, e.g. 'Enter', 'Escape', 'Tab', 'Ctrl+C', 'Ctrl+V', 'Alt+Tab', 'Win+R'.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "combo": { "type": "string" }
                    },
                    "required": ["combo"]
                }
            },
            {
                "name": "computer_open_app",
                "description": "Launch a desktop application, file, or URL (e.g. 'notepad.exe', 'calc.exe').",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "target": { "type": "string" }
                    },
                    "required": ["target"]
                }
            },
            {
                "name": "computer_wait",
                "description": "Pause for a number of milliseconds (max 15000) to let a UI transition settle.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "ms": { "type": "integer", "default": 1000 }
                    }
                }
            }
        ]
    })
}

fn execute_mcp_tool(name: &str, args: &Value) -> Result<Value, String> {
    let policy = read_policy_file();

    match name {
        "computer_screenshot" => {
            if !policy.enabled || !policy.desktop_control {
                return Err(
                    "Computer Use 未开启，请在 Settings > Computer use 中开启后再重试。".to_string(),
                );
            }
            prune_old_screenshots();
            let (png_bytes, scale) = platform::capture_desktop()?;
            save_scale_info(&scale);
            let ts = chrono::Utc::now().timestamp_millis();
            let path = computer_use_temp_dir().join(format!("screen_{ts}.png"));
            std::fs::write(&path, &png_bytes)
                .map_err(|e| format!("保存截屏文件失败: {e}"))?;
            let (cx, cy) = platform::cursor_pos();
            let (fg_title, fg_proc) = platform::foreground_window_info();
            let payload = json!({
                "saved_path": path.to_string_lossy(),
                "screen_width": scale.screen_width,
                "screen_height": scale.screen_height,
                "image_width": scale.image_width,
                "image_height": scale.image_height,
                "cursor_x": cx,
                "cursor_y": cy,
                "foreground_window": fg_title,
                "foreground_process": fg_proc,
                "hint": "Call view_file on saved_path to inspect the screenshot visually; click coordinates default to image_width x image_height space."
            });
            Ok(json!({
                "content": [
                    { "type": "text", "text": serde_json::to_string_pretty(&payload).unwrap_or_default() }
                ]
            }))
        }
        "computer_list_windows" => {
            let wins = platform::list_windows();
            Ok(json!({
                "content": [
                    { "type": "text", "text": serde_json::to_string_pretty(&wins).unwrap_or_default() }
                ]
            }))
        }
        "computer_focus_window" => {
            if !policy.enabled || !policy.desktop_control {
                return Err("Computer Use 桌面控制未启用".to_string());
            }
            let query = args.get("query").and_then(|v| v.as_str()).unwrap_or("");
            let info = platform::focus_window(query, &policy)?;
            Ok(json!({
                "content": [
                    { "type": "text", "text": serde_json::to_string_pretty(&info).unwrap_or_default() }
                ]
            }))
        }
        "computer_click" => {
            ensure_desktop_control_allowed(&policy)?;
            let x = args.get("x").and_then(|v| v.as_i64()).ok_or("缺少参数 x")? as i32;
            let y = args.get("y").and_then(|v| v.as_i64()).ok_or("缺少参数 y")? as i32;
            let button = args.get("button").and_then(|v| v.as_str()).unwrap_or("left");
            let double_click = args.get("double_click").and_then(|v| v.as_bool()).unwrap_or(false);
            let space = args.get("coord_space").and_then(|v| v.as_str()).unwrap_or("image");
            let sc = load_scale_info();
            let (sx, sy) = scale_coords(x, y, space, sc.as_ref());
            platform::mouse_click(sx, sy, button, double_click);
            Ok(json!({
                "content": [{ "type": "text", "text": format!("Clicked {button} (double={double_click}) at screen ({sx}, {sy})") }]
            }))
        }
        "computer_move" => {
            ensure_desktop_control_allowed(&policy)?;
            let x = args.get("x").and_then(|v| v.as_i64()).ok_or("缺少参数 x")? as i32;
            let y = args.get("y").and_then(|v| v.as_i64()).ok_or("缺少参数 y")? as i32;
            let space = args.get("coord_space").and_then(|v| v.as_str()).unwrap_or("image");
            let sc = load_scale_info();
            let (sx, sy) = scale_coords(x, y, space, sc.as_ref());
            platform::mouse_move(sx, sy);
            Ok(json!({
                "content": [{ "type": "text", "text": format!("Moved cursor to screen ({sx}, {sy})") }]
            }))
        }
        "computer_drag" => {
            ensure_desktop_control_allowed(&policy)?;
            let x1 = args.get("x1").and_then(|v| v.as_i64()).ok_or("缺少参数 x1")? as i32;
            let y1 = args.get("y1").and_then(|v| v.as_i64()).ok_or("缺少参数 y1")? as i32;
            let x2 = args.get("x2").and_then(|v| v.as_i64()).ok_or("缺少参数 x2")? as i32;
            let y2 = args.get("y2").and_then(|v| v.as_i64()).ok_or("缺少参数 y2")? as i32;
            let button = args.get("button").and_then(|v| v.as_str()).unwrap_or("left");
            let space = args.get("coord_space").and_then(|v| v.as_str()).unwrap_or("image");
            let sc = load_scale_info();
            let (sx1, sy1) = scale_coords(x1, y1, space, sc.as_ref());
            let (sx2, sy2) = scale_coords(x2, y2, space, sc.as_ref());
            platform::mouse_drag(sx1, sy1, sx2, sy2, button);
            Ok(json!({
                "content": [{ "type": "text", "text": format!("Dragged {button} from ({sx1}, {sy1}) to ({sx2}, {sy2})") }]
            }))
        }
        "computer_scroll" => {
            ensure_desktop_control_allowed(&policy)?;
            let delta_y = args.get("delta_y").and_then(|v| v.as_i64()).ok_or("缺少参数 delta_y")? as i32;
            let space = args.get("coord_space").and_then(|v| v.as_str()).unwrap_or("image");
            let sc = load_scale_info();
            let (px, py) = match (
                args.get("x").and_then(|v| v.as_i64()),
                args.get("y").and_then(|v| v.as_i64()),
            ) {
                (Some(x), Some(y)) => {
                    let (sx, sy) = scale_coords(x as i32, y as i32, space, sc.as_ref());
                    (Some(sx), Some(sy))
                }
                _ => (None, None),
            };
            platform::mouse_scroll(px, py, delta_y);
            Ok(json!({
                "content": [{ "type": "text", "text": format!("Scrolled delta_y={delta_y}") }]
            }))
        }
        "computer_type" => {
            ensure_desktop_control_allowed(&policy)?;
            let text = args.get("text").and_then(|v| v.as_str()).ok_or("缺少参数 text")?;
            platform::type_unicode_text(text);
            Ok(json!({
                "content": [{ "type": "text", "text": format!("Typed {} chars", text.chars().count()) }]
            }))
        }
        "computer_key" => {
            ensure_desktop_control_allowed(&policy)?;
            let combo = args.get("combo").and_then(|v| v.as_str()).ok_or("缺少参数 combo")?;
            platform::press_key_combo(combo)?;
            Ok(json!({
                "content": [{ "type": "text", "text": format!("Pressed key combo {combo}") }]
            }))
        }
        "computer_open_app" => {
            if !policy.enabled || !policy.desktop_control {
                return Err("Computer Use 桌面控制未启用".to_string());
            }
            let target = args.get("target").and_then(|v| v.as_str()).ok_or("缺少参数 target")?;
            let exe_name = PathBuf::from(target)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(target)
                .to_string();
            if !is_app_allowed_by_policy(&exe_name, &policy) {
                return Err(format!(
                    "安全策略拒绝启动 \"{target}\"（未在 Always-Allowed Apps 白名单中）"
                ));
            }
            platform::open_app(target)?;
            Ok(json!({
                "content": [{ "type": "text", "text": format!("Launched {target}") }]
            }))
        }
        "computer_wait" => {
            let ms = args.get("ms").and_then(|v| v.as_u64()).unwrap_or(1000).min(15_000);
            std::thread::sleep(std::time::Duration::from_millis(ms));
            Ok(json!({
                "content": [{ "type": "text", "text": format!("Waited {ms}ms") }]
            }))
        }
        _ => Err(format!("未知的 Computer Use 工具: {name}")),
    }
}

pub fn handle_mcp_json_message(msg: &Value) -> Option<Value> {
    let id = msg.get("id").cloned();
    let method = msg.get("method").and_then(|m| m.as_str()).unwrap_or("");

    // Notifications without `id` do not produce a response
    if id.is_none() || id.as_ref() == Some(&Value::Null) && method.starts_with("notifications/") {
        return None;
    }

    let resp = match method {
        "initialize" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "protocolVersion": msg.get("params").and_then(|p| p.get("protocolVersion")).and_then(|v| v.as_str()).unwrap_or("2024-11-05"),
                "capabilities": {
                    "tools": { "listChanged": false }
                },
                "serverInfo": {
                    "name": MCP_SERVER_NAME,
                    "version": env!("CARGO_PKG_VERSION")
                }
            }
        }),
        "ping" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {}
        }),
        "tools/list" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": mcp_tools_list_value()
        }),
        "tools/call" => {
            let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));
            let tool_name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            match execute_mcp_tool(tool_name, &args) {
                Ok(res) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": res
                }),
                Err(err) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "isError": true,
                        "content": [{ "type": "text", "text": err }]
                    }
                }),
            }
        }
        _ => {
            id.as_ref()?;
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": {
                    "code": -32601,
                    "message": format!("Method not found: {method}")
                }
            })
        }
    };
    Some(resp)
}

pub fn run_mcp_stdio_server() {
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut reader = std::io::BufReader::new(stdin.lock());
    let mut writer = std::io::BufWriter::new(stdout.lock());

    loop {
        let mut first_line = String::new();
        match reader.read_line(&mut first_line) {
            Ok(0) => break,
            Ok(_) => {}
            Err(_) => break,
        }
        let trimmed = first_line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let (payload_str, use_content_length) = if trimmed
            .to_ascii_lowercase()
            .starts_with("content-length:")
        {
            let len: usize = trimmed
                .split(':')
                .nth(1)
                .and_then(|s| s.trim().parse().ok())
                .unwrap_or(0);
            loop {
                let mut hdr = String::new();
                if reader.read_line(&mut hdr).unwrap_or(0) == 0 || hdr.trim().is_empty() {
                    break;
                }
            }
            let mut buf = vec![0u8; len];
            if reader.read_exact(&mut buf).is_err() {
                break;
            }
            (String::from_utf8_lossy(&buf).to_string(), true)
        } else {
            (trimmed.to_string(), false)
        };

        let Ok(msg) = serde_json::from_str::<Value>(&payload_str) else {
            continue;
        };
        if let Some(resp) = handle_mcp_json_message(&msg) {
            if let Ok(json_str) = serde_json::to_string(&resp) {
                if use_content_length {
                    let _ = write!(
                        writer,
                        "Content-Length: {}\r\n\r\n{}",
                        json_str.len(),
                        json_str
                    );
                } else {
                    let _ = writeln!(writer, "{json_str}");
                }
                let _ = writer.flush();
            }
        }
    }
}

// ======================= Tauri Commands =======================

#[tauri::command]
pub async fn save_computer_use_config(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    config: ComputerUseConfig,
) -> Result<ComputerUseConfig, String> {
    {
        let mut guard = state.persisted.lock().await;
        guard.computer_use = config.clone();
        save_state_to_disk(&app, &guard)?;
    }
    sync_agy_mcp_config(&config)?;
    Ok(config)
}

#[tauri::command]
pub async fn test_computer_use_screenshot() -> Result<ScreenPreviewPayload, String> {
    tokio::task::spawn_blocking(|| {
        prune_old_screenshots();
        let (png_bytes, scale) = platform::capture_desktop()?;
        save_scale_info(&scale);
        let ts = chrono::Utc::now().timestamp_millis();
        let path = computer_use_temp_dir().join(format!("preview_{ts}.png"));
        std::fs::write(&path, &png_bytes).map_err(|e| format!("写入预览截图失败: {e}"))?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
        let wins = platform::list_windows();
        let (fg_title, _) = platform::foreground_window_info();
        Ok(ScreenPreviewPayload {
            data_url: format!("data:image/png;base64,{b64}"),
            saved_path: path.to_string_lossy().to_string(),
            screen_width: scale.screen_width,
            screen_height: scale.screen_height,
            image_width: scale.image_width,
            image_height: scale.image_height,
            window_count: wins.len(),
            foreground_window: fg_title,
        })
    })
    .await
    .map_err(|e| format!("截屏任务失败: {e}"))?
}

#[tauri::command]
pub async fn read_image_data_url(path: String) -> Result<String, String> {
    let target = PathBuf::from(&path);
    let temp_dir = computer_use_temp_dir();
    let canon_dir = std::fs::canonicalize(&temp_dir).unwrap_or(temp_dir);
    let canon_target = std::fs::canonicalize(&target)
        .map_err(|e| format!("无法访问截图路径: {e}"))?;
    if !canon_target.starts_with(&canon_dir) {
        return Err("仅允许预览 Computer Use 临时截图目录内的 PNG 图片".to_string());
    }
    let bytes = tokio::fs::read(&canon_target)
        .await
        .map_err(|e| format!("读取截图失败: {e}"))?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:image/png;base64,{b64}"))
}

#[tauri::command]
pub async fn open_in_external_app(target_path: String, app_kind: String) -> Result<(), String> {
    let trimmed = target_path.trim();
    if trimmed.is_empty() {
        return Err("路径不能为空".to_string());
    }
    match app_kind.as_str() {
        "vscode" => {
            #[cfg(windows)]
            {
                std::process::Command::new("cmd.exe")
                    .args(["/C", "code", trimmed])
                    .spawn()
                    .map_err(|e| format!("无法打开 VS Code: {e}"))?;
            }
            #[cfg(not(windows))]
            {
                std::process::Command::new("code")
                    .arg(trimmed)
                    .spawn()
                    .map_err(|e| format!("无法打开 VS Code: {e}"))?;
            }
        }
        "cursor" => {
            #[cfg(windows)]
            {
                std::process::Command::new("cmd.exe")
                    .args(["/C", "cursor", trimmed])
                    .spawn()
                    .map_err(|e| format!("无法打开 Cursor: {e}"))?;
            }
            #[cfg(not(windows))]
            {
                std::process::Command::new("cursor")
                    .arg(trimmed)
                    .spawn()
                    .map_err(|e| format!("无法打开 Cursor: {e}"))?;
            }
        }
        _ => {
            #[cfg(windows)]
            {
                std::process::Command::new("explorer.exe")
                    .arg(trimmed)
                    .spawn()
                    .map_err(|e| format!("打开文件夹失败: {e}"))?;
            }
            #[cfg(target_os = "macos")]
            {
                std::process::Command::new("open")
                    .arg(trimmed)
                    .spawn()
                    .map_err(|e| format!("打开 Finder 失败: {e}"))?;
            }
            #[cfg(all(unix, not(target_os = "macos")))]
            {
                std::process::Command::new("xdg-open")
                    .arg(trimmed)
                    .spawn()
                    .map_err(|e| format!("打开文件管理器失败: {e}"))?;
            }
        }
    }
    Ok(())
}

fn parse_skill_md(name: String, raw: &str, path: String) -> WorkspaceSkillInfo {
    let mut description = String::new();
    let mut body = raw.to_string();
    if let Some(rest) = raw.strip_prefix("---") {
        if let Some(end_idx) = rest.find("\n---") {
            let fm = &rest[..end_idx];
            for line in fm.lines() {
                if let Some(desc) = line.trim().strip_prefix("description:") {
                    description = desc.trim().trim_matches(['"', '\'']).to_string();
                }
            }
            body = rest[end_idx + 4..].trim_start().to_string();
        }
    }
    WorkspaceSkillInfo {
        name,
        description,
        body,
        path,
    }
}

#[tauri::command]
pub async fn list_workspace_skills(
    workspace_path: String,
) -> Result<Vec<WorkspaceSkillInfo>, String> {
    let skills_root = PathBuf::from(&workspace_path).join(".agents").join("skills");
    if !skills_root.is_dir() {
        return Ok(Vec::new());
    }
    let mut list = Vec::new();
    let Ok(entries) = std::fs::read_dir(&skills_root) else {
        return Ok(Vec::new());
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let skill_md = dir.join("SKILL.md");
        if skill_md.is_file() {
            let name = entry.file_name().to_string_lossy().to_string();
            if let Ok(raw) = std::fs::read_to_string(&skill_md) {
                list.push(parse_skill_md(
                    name,
                    &raw,
                    skill_md.to_string_lossy().to_string(),
                ));
            }
        }
    }
    list.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(list)
}

#[tauri::command]
pub async fn save_workspace_skill(
    workspace_path: String,
    name: String,
    description: String,
    content: String,
) -> Result<(), String> {
    let clean_name: String = name
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    if clean_name.is_empty() {
        return Err("Skill 名称不能为空".to_string());
    }
    let dir = PathBuf::from(&workspace_path)
        .join(".agents")
        .join("skills")
        .join(&clean_name);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("创建 Skill 目录失败: {e}"))?;
    let desc_escaped = description.replace('"', "\\\"");
    let full = format!("---\nname: {clean_name}\ndescription: \"{desc_escaped}\"\n---\n\n{content}");
    tokio::fs::write(dir.join("SKILL.md"), full)
        .await
        .map_err(|e| format!("保存 SKILL.md 失败: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn delete_workspace_skill(
    workspace_path: String,
    name: String,
) -> Result<(), String> {
    let clean_name: String = name
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if clean_name.is_empty() {
        return Err("Skill 名称无效".to_string());
    }
    let dir = PathBuf::from(&workspace_path)
        .join(".agents")
        .join("skills")
        .join(clean_name);
    if dir.is_dir() {
        tokio::fs::remove_dir_all(&dir)
            .await
            .map_err(|e| format!("删除 Skill 失败: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scales_image_coordinates_to_screen() {
        let sc = ScreenScaleInfo {
            screen_width: 2560,
            screen_height: 1440,
            image_width: 1280,
            image_height: 720,
        };
        assert_eq!(scale_coords(640, 360, "image", Some(&sc)), (1280, 720));
        assert_eq!(scale_coords(640, 360, "screen", Some(&sc)), (640, 360));
    }

    #[test]
    fn enforces_allowlist_policy() {
        let mut policy = ComputerUseConfig::default();
        assert!(is_app_allowed_by_policy("unknown.exe", &policy));

        policy.access_mode = "allowlist".to_string();
        policy.allowed_apps = vec!["notepad.exe".to_string(), "code".to_string()];
        assert!(is_app_allowed_by_policy("Notepad.exe", &policy));
        assert!(is_app_allowed_by_policy("Code.exe", &policy));
        assert!(!is_app_allowed_by_policy("powershell.exe", &policy));
    }

    #[test]
    fn handles_mcp_initialize_and_tools_list() {
        let init_req = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": { "protocolVersion": "2024-11-05" }
        });
        let resp = handle_mcp_json_message(&init_req).unwrap();
        assert_eq!(resp["result"]["serverInfo"]["name"], MCP_SERVER_NAME);

        let list_req = json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list"
        });
        let list_resp = handle_mcp_json_message(&list_req).unwrap();
        let tools = list_resp["result"]["tools"].as_array().unwrap();
        assert!(tools.iter().any(|t| t["name"] == "computer_screenshot"));
        assert!(tools.iter().any(|t| t["name"] == "computer_click"));
    }
}
