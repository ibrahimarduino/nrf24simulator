# NRF24 Network Simulator

English | [العربية](README.ar.md)

An offline desktop application for designing and simulating nRF24L01 / nRF24L01+ networks. You draw the network with drag and drop, and a discrete-event engine runs it by the chip's rules: addresses and pipes, ACK, retransmission, FIFOs, half duplex and collisions.

> Results are estimates. The model uses datasheet figures and simplified propagation equations. It is not an electromagnetic simulation and does not replace testing real modules. See [docs/MODEL.md](docs/MODEL.md).

## Running

Requires Node.js 22.13 or later. An internet connection is needed only to install the packages the first time.

```bash
npm install
npm start          # build and run
npm run dev        # development, with live interface updates
```

If you see `Electron failed to install correctly`, run `npx install-electron --no` and try again.

On first start the program opens a **demo project** with an Arduino board running a script, a sensor, a gateway and a network analyzer. Press F5 to run it.

## Your first network

1. Drag a transmitter node and a receiver node onto the canvas.
2. Drag from the circle on the transmitter's edge to the receiver. This programs the receiver's address into the transmitter.
3. Press F5. Packets appear in the packet table.
4. Double-click the receiver and change its channel. The link turns red and shows why it fails.

A drawn link **does not guarantee communication**. It is only a programmed address. The engine decides what arrives, based on settings, distance and interference.

## What is included

| Part | Description |
|---|---|
| Packets | Every transmission with its attempts and failure reason, in HEX, ASCII and JSON, with CSV and JSON export |
| Dashboard | 12 indicators and 6 live charts |
| Links | Every pair of nodes, with physical and logical status shown separately |
| Serial monitor | Script output and received messages |
| Analyzer | Frames heard at the position of a network analyzer node |
| Problems | Invalid settings, address conflicts and board limits |
| Scenarios | 14 ready-made scenarios, plus the ones you save |
| Test bench | 8 automated tests with PDF and CSV reports |

## Shortcuts

F5 start/pause, Shift+F5 stop, F10 step one packet, F11 step one event, Ctrl+S save, Ctrl+Z/Y undo/redo, Ctrl+C/V/D copy/paste/duplicate, Ctrl+G group, Delete delete. The full list is in Settings.

## Language

The interface starts in English. To use Arabic with a right-to-left layout, open Settings and change Language. The choice is remembered.

## Node scripts

Scripts are written in JavaScript with `setup(radio)` and `loop(radio)`, and run in an isolated QuickJS interpreter (WebAssembly). The API resembles the RF24 library but **is not identical to it**: read [docs/VIRTUAL_API.md](docs/VIRTUAL_API.md).

## Tests

```bash
npm test                               # unit and integration
npm run build:app && npm run test:e2e  # drives the real application
```

## Building installers

```bash
npm run dist:win     # NSIS installer in release/
npm run dist:linux   # AppImage, deb and tar.gz
npm run dist:mac     # on macOS only
```

- Build the Linux version on Linux or WSL. Building it on Windows loses the executable permission inside the archive.
- To run the `tar.gz` archive on Linux, extract it and run `./nrf24-network-simulator`. If you get an error about `chrome-sandbox`, run this inside the folder: `sudo chown root chrome-sandbox && sudo chmod 4755 chrome-sandbox`.
- The Linux version has not been tried on a Linux machine yet, and the macOS version has not been built.
- The installers are not digitally signed, so Windows SmartScreen shows a warning during installation.

## Stored data

Projects and their previous versions (the last 30), templates, scenarios, simulation history and reports are kept in one SQLite file, `simulator.db`:
- Windows: `%APPDATA%\NRF24 Network Simulator\`
- Linux: `~/.config/NRF24 Network Simulator/`

## Current limitations

- A packet holds at most 32 bytes, as on the chip. Longer messages are not split automatically.
- Each board connects to one radio module.
- There is no multi-hop routing (mesh / RF24Network). Simple forwarding can be written in a script.
- The packet table keeps the last 5000 packets; the statistics cover all of them.

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
