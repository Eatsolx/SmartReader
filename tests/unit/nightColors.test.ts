import { describe, expect, it } from 'vitest';
import { nightColor, renderContext } from '../../src/lib/pdf/nightColors';

describe('PDF night colors', () => {
  it('maps neutral paper and ink, retaining opacity and unknown color spaces', () => {
    expect(nightColor('#ffffff')).toBe('#1e1e1e');
    expect(nightColor('#000000')).toBe('#e6e6e6');
    expect(nightColor('rgba(0, 0, 0, 0.5)')).toBe('rgba(230, 230, 230, 0.5)');
    expect(nightColor('color(display-p3 1 0 0)')).toBe('color(display-p3 1 0 0)');
    expect(nightColor('#808080')).toBe('#828282');
  });
  it('keeps accent hues and bright colors, lifting dark colors instead of inverting them', () => {
    expect(nightColor('#00ff00')).toBe('#00ff00');
    const blue = nightColor('#000080')
      .slice(1)
      .match(/../g)!
      .map((v) => parseInt(v, 16));
    expect(blue[2]).toBeGreaterThan(blue[0]);
    expect(blue[0]).toBeGreaterThan(80);
    expect(blue[0]).toBe(blue[1]);
    expect(nightColor('#ff0000').startsWith('#ff')).toBe(true);
  });
  it('recolors only the requested context during painting and restores original state on errors', () => {
    const seen: string[] = [];
    let saved = '#000000';
    const context = {
      fillStyle: '#000000',
      strokeStyle: '#000000',
      save() {
        saved = this.fillStyle;
      },
      restore() {
        this.fillStyle = saved;
      },
      fill() {},
      fillRect() {
        seen.push(this.fillStyle);
      },
      fillText() {
        throw new Error('paint');
      },
      stroke() {},
      strokeRect() {},
      strokeText() {},
      drawImage() {},
      putImageData() {},
    };
    const drawImage = context.drawImage;
    const canvas = { getContext: () => context } as unknown as HTMLCanvasElement;
    const wrapped = renderContext(canvas, 'dark');
    wrapped.fillRect(0, 0, 10, 10);
    expect(seen).toEqual(['#e6e6e6']);
    expect(context.fillStyle).toBe('#000000');
    expect(context.drawImage).toBe(drawImage);
    expect(() => wrapped.fillText('x', 0, 0)).toThrow('paint');
    expect(context.fillStyle).toBe('#000000');
  });
});
