import { expect, it } from 'vitest';
import { ThumbnailQueue } from '../../src/lib/pdf/thumbnailQueue';

it('limits thumbnail work to two jobs and skips cancelled queued jobs', async () => {
  const queue = new ThumbnailQueue(2);
  let active = 0;
  let peak = 0;
  const releases: (() => void)[] = [];
  const started: number[] = [];
  const work = (id: number) =>
    queue.run(
      async () => {
        started.push(id);
        peak = Math.max(peak, ++active);
        await new Promise<void>((resolve) => releases.push(resolve));
        active--;
      },
      () => id === 2,
    );
  const jobs = [0, 1, 2, 3].map(work);
  expect(started).toEqual([0, 1]);
  releases[0]();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(started).toEqual([0, 1, 3]);
  releases[1]();
  releases[2]();
  await Promise.all(jobs);
  expect(peak).toBe(2);
  expect(active).toBe(0);
  await queue.run(
    async () => {
      started.push(4);
    },
    () => false,
  );
  expect(started.at(-1)).toBe(4);
});
