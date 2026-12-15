export type Direction = 'left' | 'right' | 'up' | 'down';
export type Split = {
  axis: 'x' | 'y';
  ratio: number;
  first: Layout;
  second: Layout;
};
export type Layout = number | Split;
type Rect = { x: number; y: number; width: number; height: number };
export type Tile = Rect & { id: number };
export type Divider = Rect & { split: Split; min: number; max: number; size: number };

export function divide(tree: Layout, target: number, id: number, direction: Direction): Layout {
  if (typeof tree === 'number') {
    if (tree !== target) return tree;
    const before = direction === 'left' || direction === 'up';
    return {
      axis: direction === 'left' || direction === 'right' ? 'x' : 'y',
      ratio: 0.5,
      first: before ? id : target,
      second: before ? target : id,
    };
  }
  return {
    ...tree,
    first: divide(tree.first, target, id, direction),
    second: divide(tree.second, target, id, direction),
  };
}

export function removeTile(tree: Layout, id: number): Layout {
  if (typeof tree === 'number') return tree;
  if (tree.first === id) return tree.second;
  if (tree.second === id) return tree.first;
  return { ...tree, first: removeTile(tree.first, id), second: removeTile(tree.second, id) };
}

const gap = 5;
function minimum(tree: Layout, axis: Split['axis']): number {
  if (typeof tree === 'number') return axis === 'x' ? 192 : 140;
  const first = minimum(tree.first, axis),
    second = minimum(tree.second, axis);
  return axis === tree.axis ? first + gap + second : Math.max(first, second);
}

// Flatten the tree so moving/resizing a split never remounts its editors or canvases.
export function arrange(tree: Layout, width: number, height: number) {
  const tiles: Tile[] = [],
    dividers: Divider[] = [];
  function place(node: Layout, rect: Rect) {
    if (typeof node === 'number') {
      tiles.push({ ...rect, id: node });
      return;
    }
    const { first, second, axis } = node;
    const dimension = axis === 'x' ? 'width' : 'height';
    const size = Math.max(1, rect[dimension] - gap);
    const a = minimum(first, axis),
      b = minimum(second, axis);
    // If the window shrinks, share the shortage instead of hiding a sibling.
    const scale = Math.min(1, size / (a + b));
    const min = a * scale,
      max = Math.max(min, size - b * scale);
    const cut = Math.round(Math.max(min, Math.min(max, size * node.ratio)));
    dividers.push({
      ...rect,
      split: node,
      size,
      min,
      max,
      [dimension]: gap,
      [axis]: rect[axis] + cut,
    });
    place(first, { ...rect, [dimension]: cut });
    place(second, { ...rect, [axis]: rect[axis] + cut + gap, [dimension]: size - cut });
  }
  place(tree, { x: 0, y: 0, width, height });
  return { tiles, dividers };
}

export function neighbor(tiles: Tile[], id: number, direction: Direction) {
  const origin = tiles.find((t) => t.id === id);
  if (!origin) return;
  const vertical = direction === 'up' || direction === 'down';
  const axis = vertical ? 'y' : 'x',
    span = vertical ? 'height' : 'width';
  const cross = vertical ? 'x' : 'y',
    breadth = vertical ? 'width' : 'height';
  const forward = direction === 'right' || direction === 'down';
  let nearest: Tile | undefined,
    best = Infinity;
  for (const tile of tiles) {
    const distance = forward
      ? tile[axis] - origin[axis] - origin[span]
      : origin[axis] - tile[axis] - tile[span];
    const overlap =
      Math.min(origin[cross] + origin[breadth], tile[cross] + tile[breadth]) -
      Math.max(origin[cross], tile[cross]);
    if (distance < 0 || overlap <= 0) continue;
    const score = distance + Math.abs(tile[cross] + tile[breadth] / 2 - origin[cross] - origin[breadth] / 2);
    if (score < best) {
      nearest = tile;
      best = score;
    }
  }
  return nearest?.id;
}
