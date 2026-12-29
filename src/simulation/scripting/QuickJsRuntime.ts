import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-singlefile-mjs-release-sync';
import { PRELUDE } from './prelude';
import type { ScriptContext, ScriptInstance, ScriptResult, ScriptRuntime } from './types';

/**
 * The work limit counts interpreter checkpoints (one per ~10 000 jumps or calls), not milliseconds:
 * a busy computer must not stop a correct script or change a simulation's result.
 * The wall-clock limit is only a safety net.
 */
export const SCRIPT_LIMITS = { memoryBytes: 8 * 1024 * 1024, stackBytes: 256 * 1024, checkpoints: 200, wallMs: 2000, sourceChars: 100_000 };

let modulePromise: Promise<QuickJSWASMModule> | null = null;

/** Loads the WebAssembly interpreter once. */
export async function createScriptRuntime(): Promise<ScriptRuntime> {
  modulePromise ??= newQuickJSWASMModuleFromVariant(variant);
  const quickjs = await modulePromise;
  return { create: (source, seed) => new QuickJsInstance(quickjs, source, seed) };
}

/** One isolated interpreter per node: own heap, no DOM, no network, no Node.js, hard limits. */
class QuickJsInstance implements ScriptInstance {
  private vm;
  private runtime;
  private broken: string | null = null;

  constructor(quickjs: QuickJSWASMModule, source: string, seed: number) {
    this.runtime = quickjs.newRuntime();
    this.runtime.setMemoryLimit(SCRIPT_LIMITS.memoryBytes);
    this.runtime.setMaxStackSize(SCRIPT_LIMITS.stackBytes);
    this.vm = this.runtime.newContext();
    this.broken = this.eval(`globalThis.__seed=${seed >>> 0};${PRELUDE}`).error;
    if (source.length > SCRIPT_LIMITS.sourceChars) this.broken = 'Script is too long';
    this.broken ??= this.eval(source).error;
  }

  private eval(code: string): { value: unknown; error: string | null } {
    let left = SCRIPT_LIMITS.checkpoints;
    const deadline = Date.now() + SCRIPT_LIMITS.wallMs;
    this.runtime.setInterruptHandler(() => --left < 0 || Date.now() > deadline);
    const r = this.vm.evalCode(code, 'node-script.js');
    if (r.error) {
      const e = this.vm.dump(r.error);
      r.error.dispose();
      const msg = e && typeof e === 'object' ? `${e.name ?? 'Error'}: ${e.message ?? ''}` : String(e);
      return { value: null, error: /interrupted/.test(msg) ? 'Execution stopped: exceeded the work limit for one call' : msg };
    }
    const value = this.vm.dump(r.value);
    r.value.dispose();
    return { value, error: null };
  }

  call(fn: 'setup' | 'loop', ctx: ScriptContext): ScriptResult {
    const fail = (error: string): ScriptResult => ({ commands: [], consumed: 0, error });
    if (this.broken) return fail(this.broken);
    const { value, error } = this.eval(`__run(${JSON.stringify(fn)}, ${JSON.stringify(JSON.stringify(ctx))})`);
    if (error) { this.broken = error; return fail(error); }
    try {
      const r = JSON.parse(value as string) as ScriptResult;
      if (!Array.isArray(r.commands)) return fail('Invalid script result');
      return { commands: r.commands, consumed: Math.max(0, Math.min(Number(r.consumed) || 0, ctx.rx.length)), error: r.error };
    } catch { return fail('Invalid script result'); }
  }

  dispose() { this.vm.dispose(); this.runtime.dispose(); }
}
