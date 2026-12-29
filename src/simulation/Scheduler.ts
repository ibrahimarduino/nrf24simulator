interface Entry { time: number; seq: number; run: () => void; cancelled: boolean }
export interface ScheduledEvent { cancel(): void }

/** Discrete-event queue (binary heap). Time is simulated microseconds; ties run in insertion order. */
export class Scheduler {
  private heap: Entry[] = [];
  private seq = 0;
  now = 0;

  at(time: number, run: () => void): ScheduledEvent {
    const e: Entry = { time: Math.max(time, this.now), seq: this.seq++, run, cancelled: false };
    this.push(e);
    return { cancel: () => { e.cancelled = true; } };
  }
  after(delay: number, run: () => void): ScheduledEvent { return this.at(this.now + delay, run); }

  /** Time of the next live event, or null. */
  peek(): number | null {
    while (this.heap.length && this.heap[0].cancelled) this.pop();
    return this.heap.length ? this.heap[0].time : null;
  }

  /** Executes one event. Returns false when the queue is empty. */
  step(): boolean {
    if (this.peek() === null) return false;
    const e = this.pop()!;
    this.now = e.time;
    e.run();
    return true;
  }

  clear() { this.heap = []; this.now = 0; this.seq = 0; }

  private less(a: Entry, b: Entry) { return a.time < b.time || (a.time === b.time && a.seq < b.seq); }
  private push(e: Entry) {
    const h = this.heap;
    let i = h.push(e) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(h[i], h[p])) break;
      [h[i], h[p]] = [h[p], h[i]]; i = p;
    }
  }
  private pop(): Entry | undefined {
    const h = this.heap;
    if (!h.length) return undefined;
    const top = h[0], last = h.pop()!;
    if (h.length) {
      h[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < h.length && this.less(h[l], h[m])) m = l;
        if (r < h.length && this.less(h[r], h[m])) m = r;
        if (m === i) break;
        [h[i], h[m]] = [h[m], h[i]]; i = m;
      }
    }
    return top;
  }
}
