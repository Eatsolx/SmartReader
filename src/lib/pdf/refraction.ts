// WebView fallback: sample only the strip of paper underneath each control.
// A rounded lens bends rays toward its centre, most strongly near the rim.
// Cache the mapping across scroll frames; never read back an entire PDF page.
function displacement(width: number, height: number) {
  const radius = Math.min(23, height / 2, width / 2);
  const bevel = Math.min(11, radius);
  const indices = new Uint32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x + 0.5 - width / 2,
        dy = y + 0.5 - height / 2;
      const nx = Math.max(0, Math.abs(dx) - width / 2 + radius) * Math.sign(dx);
      const ny = Math.max(0, Math.abs(dy) - height / 2 + radius) * Math.sign(dy);
      const length = Math.hypot(nx, ny);
      const slope = Math.min(1, Math.max(0, 1 - (radius - length) / bevel));
      const offset = (bevel * 0.9 * slope * slope) / Math.max(1, length);
      indices[y * width + x] = Math.round(y - ny * offset) * width + Math.round(x - nx * offset);
    }
  }
  return indices;
}

function lens(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.className = 'refraction';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  const output = context.createImageData(width, height);
  return { canvas, context, output, indices: displacement(width, height) };
}

const active = new Map<HTMLElement, ReturnType<typeof lens>>();

export function paintLenses(visible: HTMLElement[], clear: boolean) {
  const pages = [...document.querySelectorAll<HTMLCanvasElement>('.pdf-page canvas.ready')]
    .filter((page) => page.width && page.height)
    .map((page) => ({ page, bounds: page.getBoundingClientRect() }));
  const viewport = document.querySelector('.reader-scroll')?.getBoundingClientRect();
  const painted = new Set<HTMLElement>();
  for (const el of visible) {
    if (!viewport || !pages.length || !el.matches('.workspace-actions,.toolbar')) continue;
    const rect = el.getBoundingClientRect();
    const sources = pages.filter(
      ({ bounds }) =>
        Math.max(bounds.left, viewport.left) < rect.right &&
        Math.min(bounds.right, viewport.right) > rect.left &&
        Math.max(bounds.top, viewport.top) < rect.bottom &&
        Math.min(bounds.bottom, viewport.bottom) > rect.top,
    );
    if (!sources.length) continue;
    const width = Math.round(rect.width),
      height = Math.round(rect.height);
    let layer = active.get(el);
    if (!layer || layer.canvas.width !== width || layer.canvas.height !== height) {
      layer?.canvas.remove();
      layer = lens(width, height);
      active.set(el, layer);
      el.append(layer.canvas);
    }
    painted.add(el);
    const { context, output, indices, canvas } = layer;
    context.clearRect(0, 0, width, height);
    context.save();
    context.beginPath();
    context.rect(viewport.x - rect.x, viewport.y - rect.y, viewport.width, viewport.height);
    context.clip();
    for (const { page, bounds } of sources) {
      const sx = page.width / bounds.width,
        sy = page.height / bounds.height;
      context.drawImage(
        page,
        (rect.x - bounds.x) * sx,
        (rect.y - bounds.y) * sy,
        rect.width * sx,
        rect.height * sy,
        0,
        0,
        width,
        height,
      );
    }
    context.restore();
    const pixels = new Uint32Array(context.getImageData(0, 0, width, height).data.buffer);
    const dest = new Uint32Array(output.data.buffer);
    for (let i = 0; i < indices.length; i++) dest[i] = pixels[indices[i]];
    context.putImageData(output, 0, 0);
    canvas.style.opacity = clear ? '0.9' : '0.65';
  }
  for (const [el, { canvas }] of active) {
    if (painted.has(el)) continue;
    canvas.remove();
    active.delete(el);
  }
}
