export type PanelWidths = { left: number; right: number };
export const PANEL_KEY = 'smartreader-next.panels.v1';
export function panelWidth(value: number, side: 'left' | 'right'): number {
  const [min, max, fallback] = side === 'left' ? [180, 380, 236] : [300, 680, 420];
  return Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : fallback;
}
export function readPanels(): PanelWidths {
  try {
    const v = JSON.parse(localStorage.getItem(PANEL_KEY) ?? '{}');
    return { left: panelWidth(v.left, 'left'), right: panelWidth(v.right, 'right') };
  } catch {
    return { left: 236, right: 420 };
  }
}
export function savePanels(value: PanelWidths) {
  try {
    localStorage.setItem(PANEL_KEY, JSON.stringify(value));
  } catch {
    /* In-memory layout remains usable. */
  }
}
