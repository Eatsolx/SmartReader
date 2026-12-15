export class ThumbnailQueue {
  private active = 0;
  private waiting: (() => void)[] = [];
  constructor(private readonly limit = 2) {}

  async run(work: () => Promise<void>, cancelled: () => boolean): Promise<void> {
    if (this.active >= this.limit) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      if (!cancelled()) await work();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}

export const thumbnailQueue = new ThumbnailQueue();
