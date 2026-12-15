use std::sync::Mutex;
use tauri::{LogicalPosition, LogicalSize};

#[derive(Default)]
pub struct Workspace(pub Mutex<Expansion>);
#[derive(Default)]
pub struct Expansion {
    padding: f64,
    added: f64,
    last_width: f64,
}

fn target_width(width: f64, available: f64, previous: f64, padding: f64, added: f64) -> f64 {
    let change = padding - previous;
    if change > 0.0 {
        (width + change).min(available).max(width)
    } else {
        // Consume the screen-clamped part first. Closing one of two panels must
        // not shrink the window while the remaining panel still needs that room.
        let unexpanded = (previous - added).max(0.0);
        (width - (-change - unexpanded).max(0.0).min(added)).max(520.0)
    }
}

// Grow only into the current display's usable area; never unmaximize a window.
// Remember actual growth, not requested growth, so closing a clamped panel does
// not accidentally make the reader smaller than it was before opening it.
#[tauri::command]
pub fn workspace_panels(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Workspace>,
    padding: f64,
) -> Result<(), String> {
    if !padding.is_finite() || !(0.0..=1400.0).contains(&padding) {
        return Err("侧栏尺寸无效。".into());
    }
    let mut saved = state.0.lock().map_err(|_| "窗口状态不可用。")?;
    let previous = saved.padding;
    saved.padding = padding;
    if window.is_fullscreen().map_err(|e| e.to_string())?
        || window.is_maximized().map_err(|e| e.to_string())?
    {
        saved.added = 0.0;
        saved.last_width = 0.0;
        return Ok(());
    }
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let size = window
        .inner_size()
        .map_err(|e| e.to_string())?
        .to_logical::<f64>(scale);
    if saved.last_width > 0.0 && (size.width - saved.last_width).abs() > 3.0 {
        saved.added = 0.0;
    }
    let Some(monitor) = window.current_monitor().map_err(|e| e.to_string())? else {
        return Ok(());
    };
    let area = monitor.work_area();
    let available = f64::from(area.size.width) / scale;
    let next = target_width(size.width, available, previous, padding, saved.added);
    if (next - size.width).abs() > 0.5 {
        let position = window
            .outer_position()
            .map_err(|e| e.to_string())?
            .to_logical::<f64>(scale);
        let left = f64::from(area.position.x) / scale;
        let x = position.x.min(left + available - next).max(left);
        window
            .set_size(LogicalSize::new(next, size.height))
            .map_err(|e| e.to_string())?;
        window
            .set_position(LogicalPosition::new(x, position.y))
            .map_err(|e| e.to_string())?;
        saved.added = (saved.added + next - size.width).max(0.0);
    }
    saved.last_width = next;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::target_width;
    #[test]
    fn expands_and_restores_only_actual_added_width() {
        assert_eq!(target_width(1040.0, 1440.0, 0.0, 236.0, 0.0), 1276.0);
        assert_eq!(target_width(1276.0, 1440.0, 236.0, 656.0, 236.0), 1440.0);
        assert_eq!(target_width(1440.0, 1440.0, 656.0, 420.0, 400.0), 1440.0);
        assert_eq!(target_width(1440.0, 1440.0, 420.0, 0.0, 400.0), 1040.0);
        assert_eq!(target_width(1440.0, 1440.0, 420.0, 0.0, 0.0), 1440.0);
    }
}
