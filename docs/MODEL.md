# Simulation model and assumptions

English | [العربية](ar/MODEL.md)

## Taken from the datasheet (nRF24L01+ v1.0)

- Air time: `(8 + address + 9 with Enhanced ShockBurst + payload + CRC) / data rate`, in bits, and a 130 µs settling time.
- Sensitivity at 0.1% BER: -94, -85 and -82 dBm for 250K, 1M and 2M.
- C/I ratios for the same and adjacent channels, with linear interpolation between them.
- Current by transmit power and data rate.
- Three-level FIFOs, six pipes (2 to 5 share their upper bytes with pipe 1), and a two-bit packet ID for detecting duplicates.
- ARD from 250 to 4000 µs and ARC up to 15. An ACK succeeds only if it ends before ARD expires. This reproduces the ACK payload limits given in the datasheet (checked by an automated test).

## Propagation

```
PL(d) = PL(1 m) + 10·n·log10(d) + Xσ
PL(1 m) = 20·log10(f MHz) − 27.55
RSSI = transmit power + PA + both antenna gains − PL(d)
```

- `Xσ` is fixed for each pair of nodes and equal in both directions. A separate variation is added for each packet.
- Distance is the nodes' separation on the canvas multiplied by the scale.

## Reception decision

1. Channel, data rate, address width, CRC, frame format, payload type and address all match.
2. The radio is in receive mode, had settled before the frame began, and is not busy with another frame.
3. The `S/(N+I)` margin over the sensitivity limit is computed for each part of the frame, including every simultaneous transmission after channel filtering.
4. `BER = ½·e^(−6.21·10^(margin/10))`, an FSK curve set to 0.1% at sensitivity, followed by a random draw using the probability that every bit is intact.

With CRC off, a damaged payload is delivered with bit errors, as on the chip.

## Assumptions and simplifications

- **PA/LNA**: +20 dB transmit and 10 dB receive, with currents of 115/45 mA. These are typical of commercial boards and do not come from Nordic.
- **Microcontroller**: reads the FIFO after 50 µs plus SPI time, and reacts to a failed transmission within 20 to 500 µs. This is an assumption.
- **Generators**: ±0.5% variation in the interval, and a random start within the first second.
- **Broadcast** is a virtual feature that the chip does not have. It is received without using a pipe.
- **Wi-Fi**: a flat 20 MHz spectrum that hits a whole frame or misses it, according to the duty cycle.
- **Pipe 0**: the program is assumed to set it up for receiving ACKs, as the RF24 library does.
- **Frame format**: Enhanced ShockBurst is used if auto ACK, ARC > 0 or dynamic payload is on.
- Not modelled: multipath delay, frequency drift, receiver saturation at close range, antenna radiation patterns, polarisation, supply ripple, and common faults in clone chips.

## Verification

- `tests/integration/scenarios.test.ts` compares collisions with unslotted ALOHA theory, `e^(−2G)`.
- The model has not been compared with measurements from real hardware.

## What the figures mean

- **Succeeded/failed** is the sender's view (whether an ACK arrived). **Received/lost** is actual arrival at the destination. If a packet arrives but its ACK is lost, it is both received and failed.
- **RSSI** is a computed value. The chip provides only one bit (RPD), which indicates a level above -64 dBm.
- **Latency** runs from writing the packet to the FIFO until its reception is complete.
