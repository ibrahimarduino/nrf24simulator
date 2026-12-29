import type { Environment } from '../types/network';
import { Random, hashString } from '../utils/random';

export interface Point { x: number; y: number }

/** Log-distance path loss with static, reciprocal per-link shadowing. */
export class PropagationModel {
  private shadow = new Map<string, number>();
  constructor(private env: Environment) {}

  distanceM(a: Point, b: Point) { return Math.hypot(a.x - b.x, a.y - b.y) * this.env.metersPerPixel; }

  /** Free-space loss at the reference distance d0 = 1 m. */
  static referenceLossDb(freqMhz: number) { return 20 * Math.log10(freqMhz) - 27.55; }

  /** PL(d) = PL(d0) + 10·n·log10(d/d0), without shadowing. Clamped below 0.1 m (near field). */
  meanPathLossDb(distanceM: number, freqMhz: number) {
    return PropagationModel.referenceLossDb(freqMhz) + 10 * this.env.pathLossExponent * Math.log10(Math.max(distanceM, 0.1));
  }

  /** Xσ for a pair of nodes: fixed for a given seed and identical in both directions. */
  shadowingDb(idA: string, idB: string) {
    if (this.env.shadowingSigmaDb === 0) return 0;
    const key = idA < idB ? `${idA}|${idB}` : `${idB}|${idA}`;
    let v = this.shadow.get(key);
    if (v === undefined) {
      v = new Random(hashString(`${this.env.seed}|${key}`)).gaussian();
      this.shadow.set(key, v);
    }
    return v * this.env.shadowingSigmaDb;
  }

  pathLossDb(a: Point & { id: string }, b: Point & { id: string }, freqMhz: number) {
    return this.meanPathLossDb(this.distanceM(a, b), freqMhz) + this.shadowingDb(a.id, b.id);
  }

  /** Distance at which the mean loss equals the budget; used for the coverage circle. */
  rangeForBudgetM(budgetDb: number, freqMhz: number) {
    return 10 ** ((budgetDb - PropagationModel.referenceLossDb(freqMhz)) / (10 * this.env.pathLossExponent));
  }
}
