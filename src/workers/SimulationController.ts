import type { Network } from '../types/network';
import type { NodeRuntime, SimSnapshot, SimStatus, WorkerCommand, WorkerMessage } from '../types/simulation';
import { SimulationEngine } from '../simulation/SimulationEngine';
import type { ScriptRuntime } from '../simulation/scripting/types';
import { emptyNetwork } from '../nodes/catalog';

const TICK_MS = 16, BUDGET_MS = 12, SNAPSHOT_MS = 66, HEALTH_MS = 250;

/** Maps wall-clock time to simulated time and streams increments to the UI. Runs inside the worker. */
export class SimulationController {
  private network: Network = emptyNetwork();
  private engine: SimulationEngine;
  private status: SimStatus = 'stopped';
  private speed = 1;
  private lastTick = 0;
  private lastSnapshot = 0;
  private lastHealth = -Infinity;
  private health = new Map<string, NodeRuntime['health']>();
  private measured = { wall: 0, sim: 0, speed: 0 };
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private scripts: ScriptRuntime | undefined, private post: (m: WorkerMessage) => void, private clock: () => number = () => performance.now()) {
    this.engine = new SimulationEngine(this.network, { scripts });
  }

  handle(c: WorkerCommand) {
    switch (c.type) {
      case 'load': this.network = c.network; this.halt(); this.rebuild(); break;
      case 'update':
        this.network = c.network;
        if (this.status === 'stopped') this.rebuild();
        else { this.engine.update(c.network); this.snapshot(false, true); }
        break;
      case 'start':
        if (this.status === 'stopped' && this.engine.now > 0) this.rebuild();
        this.engine.start();
        this.status = 'running'; this.lastTick = this.clock();
        this.measured = { wall: this.lastTick, sim: this.engine.now, speed: this.speed };
        this.timer ??= setInterval(() => this.tick(), TICK_MS);
        this.snapshot(false, true);
        break;
      case 'pause': if (this.status === 'running') { this.halt('paused'); this.snapshot(false, true); } break;
      // Stop keeps the results on screen; reset clears them.
      case 'stop': this.halt(); this.snapshot(false, true); break;
      case 'reset': this.halt(); this.rebuild(); break;
      case 'step':
        if (this.status === 'running') break;
        if (this.status === 'stopped') { if (this.engine.now > 0) this.rebuild(); this.engine.start(); this.status = 'paused'; }
        if (c.unit === 'packet') this.engine.stepPacket(); else this.engine.step();
        this.snapshot(false, true);
        break;
      case 'speed': if (c.value > 0 && c.value <= 1000) this.speed = c.value; break;
      case 'send': {
        const err = this.status === 'stopped' ? 'NOT_RUNNING' : this.engine.send(c.request);
        if (err) this.post({ type: 'error', message: err });
        this.snapshot(false, true);
        break;
      }
    }
  }
  dispose() { this.halt(); this.engine.dispose(); }

  private halt(to: SimStatus = 'stopped') {
    if (this.timer) clearInterval(this.timer);
    this.timer = null; this.status = to;
  }
  private rebuild() {
    this.engine.dispose();
    this.engine = new SimulationEngine(this.network, { scripts: this.scripts });
    this.snapshot(true, true);
  }

  tick() {
    const now = this.clock();
    const target = this.engine.now + Math.min(now - this.lastTick, 250) * 1000 * this.speed;
    this.lastTick = now;
    // If the requested speed is out of reach, simulated time falls behind instead of the UI freezing.
    this.engine.runUntil(target, () => this.clock() - now > BUDGET_MS);
    if (now - this.measured.wall >= 500) this.measured = { speed: (this.engine.now - this.measured.sim) / 1000 / (now - this.measured.wall), wall: now, sim: this.engine.now };
    if (now - this.lastSnapshot >= SNAPSHOT_MS) this.snapshot(false, false);
  }

  private snapshot(full: boolean, forceHealth: boolean) {
    const now = this.clock();
    this.lastSnapshot = now;
    const refresh = forceHealth || now - this.lastHealth >= HEALTH_MS;
    const nodes = this.engine.nodeStates(refresh ? undefined : this.health);
    if (refresh) { this.lastHealth = now; this.health = new Map(nodes.map((n) => [n.id, n.health])); }
    const snapshot: SimSnapshot = {
      status: this.status, timeUs: this.engine.now, requestedSpeed: this.speed, effectiveSpeed: this.status === 'running' ? this.measured.speed : 0,
      nodes, totals: { ...this.engine.packets.totals }, events: this.engine.eventsApplied, ...this.engine.packets.drain(),
    };
    this.post({ type: 'snapshot', snapshot, full });
  }
}
