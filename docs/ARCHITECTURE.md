# Architecture

English | [العربية](ar/ARCHITECTURE.md)

```
electron/        Main process, preload and IPC channels (all input is checked)
database/        AppDatabase: SQLite schema and migrations
scenarios/       14 scenarios and the demo project: ordinary networks, no scripted results
src/simulation/  The engine. Imports no React, DOM or Electron
src/workers/     Runs the engine and the test bench in Web Workers
src/nodes/       Component catalogue and default values
src/store/       Zustand: project (with undo), simulation mirror, interface
src/services/    Saving, export, file validation and worker communication
src/components/  The interface
src/i18n/        English and Arabic texts (English is the default)
tests/           unit, integration and e2e
```

## Data flow

```
Interface ──edit──▶ store/project ──update──▶ worker: SimulationController ▶ SimulationEngine
   ▲                                                              │
   └────────── store/simulation ◀──incremental snapshot every 66 ms──┘
```

The interface never computes a transmission result. It displays the engine's snapshots, and colours links by calling `NetworkManager`, the same class the engine uses.

## Engine modules

| File | Responsibility |
|---|---|
| `Scheduler` | Event queue in virtual time (µs) |
| `RadioModel` | Chip constants, air time and addresses |
| `PropagationModel` | Path loss and shadowing |
| `InterferenceModel` | S/(N+I), error probability and Wi-Fi |
| `ChannelModel` | Frames on the air and how they overlap |
| `SimulatedRadio` | Enhanced ShockBurst state machine for each radio |
| `NetworkManager` | Physical and logical compatibility, and wiring |
| `PacketManager` | Packet records, counters and time series |
| `DataGenerator` | Payload generation |
| `scripting/` | Script isolation, and running script commands in simulated time |
| `testbench/` | Automated experiments |

The engine advances only through `runUntil(t)` or `step()` and knows nothing about real time. Speed control, pausing, stepping and fast tests therefore all use the same code. If the requested speed cannot be reached, virtual time falls behind but the interface does not freeze, and the toolbar shows the actual speed.

Results are repeatable: the same network and seed give the same packets. Edits made during a run take effect at the moment of the edit.

## Security

- `contextIsolation` and `sandbox` are on and `nodeIntegration` is off, with a strict CSP and an `app://` protocol instead of `file://`.
- The renderer has no direct disk access. IPC channels check the sender and the input, and the user picks file paths in the system dialog.
- Node scripts run neither in the main process nor in the worker's own JavaScript. Each node has a separate QuickJS interpreter with 8 MB of memory, an instruction limit, and no network or file access. It receives JSON and returns a list of commands, which the engine checks.
- Imported project files are checked structurally, and unknown keys are removed.

## Differences from the structure proposed in the specification

- `node:sqlite`, built into Electron, is used instead of a native module, so installation needs no C++ compiler.
- `Validation` and `SimulatedRadio` were added as separate files.
