import { Activity, Antenna, ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Cpu, Gauge, Microchip, Radio, RadioTower, Router, ScanSearch, SquareTerminal, Thermometer, type LucideIcon } from 'lucide-react';
import type { NodeKind } from '../../types/network';
const ICONS: Record<NodeKind, LucideIcon> = {
  nrf24l01: Radio, nrf24l01p: Antenna, nrf24l01p_pa: RadioTower, transmitter: ArrowUpFromLine, receiver: ArrowDownToLine, bidirectional: ArrowLeftRight, gateway: Router,
  arduino_uno: Cpu, arduino_nano: Microchip, esp32: Activity, raspberry_pi: Cpu, sensor: Thermometer, actuator: Gauge, serial_monitor: SquareTerminal, analyzer: ScanSearch,
};
export const KindIcon = ({ kind, size = 16 }: { kind: NodeKind; size?: number }) => { const I = ICONS[kind]; return <I size={size} aria-hidden />; };
