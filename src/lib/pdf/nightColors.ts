import type { Theme } from '../state/theme';

// Drawing-time recoloring, inspired by doq's reader mode (MIT). Unlike doq's
// global hooks, these wrappers belong only to PDF render contexts. Fonts,
// measurement canvases, image pixels and the application's UI stay untouched.
const PAPER = 30;
const INK = 230;
const styles = new Map<string, string>();
const wrapped = new WeakSet<CanvasRenderingContext2D>();

function luminance(rgb: readonly number[]): number {
  const linear = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}
const paperLuminance = luminance([PAPER, PAPER, PAPER]);

export function nightColor(style: string): string {
  const cached = styles.get(style);
  if (cached) return cached;
  // Canvas normalizes PDF.js's solid colors to hex or rgb(a). Unknown CSS color
  // spaces, patterns and gradients are left to the renderer, not guessed at.
  const hex = /^#([\da-f]{6})$/i.exec(style);
  const rgba = /^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i.exec(style);
  if (!hex && !rgba) return style;
  const rgb = hex
    ? [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16))
    : rgba!.slice(1, 4).map(Number);
  const alpha = rgba?.[4];
  let mapped: number[];
  if (Math.max(...rgb) - Math.min(...rgb) <= 18) {
    const shade = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
    const gray = Math.round(PAPER + (INK - PAPER) * (1 - shade));
    mapped = [gray, gray, gray];
  } else {
    // Keep accent hues, lifting only colors that would disappear on dark paper.
    let low = 0,
      high = 1;
    const blend = (amount: number) => rgb.map((v) => v + (255 - v) * amount);
    if ((luminance(rgb) + 0.05) / (paperLuminance + 0.05) >= 4.5) high = 0;
    else
      for (let i = 0; i < 12; i++) {
        const middle = (low + high) / 2;
        if ((luminance(blend(middle)) + 0.05) / (paperLuminance + 0.05) >= 4.5) high = middle;
        else low = middle;
      }
    mapped = blend(high).map(Math.round);
  }
  const result =
    alpha === undefined
      ? `#${mapped.map((v) => v.toString(16).padStart(2, '0')).join('')}`
      : `rgba(${mapped.join(', ')}, ${alpha})`;
  if (styles.size >= 2048) styles.clear();
  styles.set(style, result);
  return result;
}

function attach(context: CanvasRenderingContext2D, dark: () => boolean): CanvasRenderingContext2D {
  if (wrapped.has(context)) return context;
  wrapped.add(context);
  const methods = ['fill', 'fillRect', 'fillText', 'stroke', 'strokeRect', 'strokeText'] as const;
  for (const method of methods) {
    const paint = context[method];
    const property = method.startsWith('fill') ? 'fillStyle' : 'strokeStyle';
    Object.defineProperty(context, method, {
      configurable: true,
      writable: true,
      value: (...args: unknown[]) => {
        const original = context[property];
        const color = dark() && typeof original === 'string' ? nightColor(original) : original;
        if (color === original) return Reflect.apply(paint, context, args);
        context.save();
        try {
          context[property] = color;
          return Reflect.apply(paint, context, args);
        } finally {
          context.restore();
        }
      },
    });
  }
  return context;
}

export function renderContext(canvas: HTMLCanvasElement, theme: Theme): CanvasRenderingContext2D {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法创建 PDF 绘图画布。');
  return attach(context, () => theme === 'dark');
}

type CanvasEntry = { canvas: HTMLCanvasElement | null; context: CanvasRenderingContext2D | null };

// PDF.js's public CanvasFactory hook also covers vector transparency groups.
// drawImage/putImageData are deliberately NOT wrapped: photos retain their RGB.
export class ReaderCanvasFactory {
  private document: Document;
  private enableHWA: boolean;
  constructor({
    ownerDocument = document,
    enableHWA = false,
  }: { ownerDocument?: Document; enableHWA?: boolean } = {}) {
    this.document = ownerDocument;
    this.enableHWA = enableHWA;
  }
  create(width: number, height: number): CanvasEntry {
    if (width <= 0 || height <= 0) throw new Error('Invalid canvas size');
    const canvas = this.document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: !this.enableHWA });
    if (!context) throw new Error('无法创建 PDF 绘图画布。');
    return { canvas, context: attach(context, () => this.document.documentElement.dataset.theme === 'dark') };
  }
  reset(entry: CanvasEntry, width: number, height: number): void {
    if (!entry.canvas || width <= 0 || height <= 0) throw new Error('Invalid canvas size');
    entry.canvas.width = width;
    entry.canvas.height = height;
  }
  destroy(entry: CanvasEntry): void {
    if (entry.canvas) entry.canvas.width = entry.canvas.height = 0;
    entry.canvas = null;
    entry.context = null;
  }
  getNoAlphaContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    const context = canvas.getContext('2d', { alpha: false, willReadFrequently: !this.enableHWA });
    if (!context) throw new Error('无法创建 PDF 绘图画布。');
    return attach(context, () => this.document.documentElement.dataset.theme === 'dark');
  }
}
