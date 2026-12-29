import { createNode, emptyNetwork } from '../src/nodes/catalog';
import { defaultPipe } from '../src/simulation/NetworkManager';
import { pipeAddress } from '../src/simulation/RadioModel';
import type { Environment, GeneratorConfig, HardwareConfig, NetNode, Network, NodeKind, RadioConfig, TimelineEvent } from '../src/types/network';

/** Small builder: scenarios are ordinary networks, with no scripted outcomes. */
class Builder {
  net: Network = emptyNetwork();
  constructor(env: Partial<Environment> = {}) {
    // Scenarios use no shadowing unless they say so, so the geometry explains the result.
    this.net.environment = { ...this.net.environment, shadowingSigmaDb: 0, ...env };
  }
  add(kind: NodeKind, name: string, xM: number, yM: number, o: { radio?: Partial<RadioConfig>; gen?: Partial<GeneratorConfig>; hw?: Partial<HardwareConfig>; script?: string } = {}): NetNode {
    const px = this.net.environment.metersPerPixel;
    const n = createNode(kind, this.net.nodes.length + 1, Math.round(xM / px), Math.round(yM / px), `n${this.net.nodes.length + 1}`);
    n.name = name;
    Object.assign(n.radio ?? {}, o.radio);
    Object.assign(n.hardware ?? {}, o.hw);
    Object.assign(n.generator ?? {}, o.gen);
    if (o.script && n.script) n.script = { ...n.script, enabled: true, source: o.script };
    this.net.nodes.push(n);
    return n;
  }
  rf(a: NetNode, b: NetNode, pipe = defaultPipe(b.radio!) ?? 1, address = pipeAddress(b.radio!, pipe)) {
    this.net.edges.push({ id: `e${this.net.edges.length + 1}`, kind: 'rf', source: a.id, target: b.id, pipe, address });
    a.radio!.txAddress = address;
    return this;
  }
  wire(a: NetNode, b: NetNode) { this.net.edges.push({ id: `e${this.net.edges.length + 1}`, kind: 'wire', source: a.id, target: b.id }); return this; }
  at(atMs: number, node: NetNode, action: TimelineEvent['action'], value?: number) { this.net.timeline.push({ id: `t${this.net.timeline.length + 1}`, atMs, nodeId: node.id, action, value }); return this; }
}

export interface Scenario { id: string; title: { ar: string; en: string }; description: { ar: string; en: string }; build: () => Network }

export const SCENARIOS: Scenario[] = [
  {
    id: 'point-to-point', title: { ar: 'اتصال نقطة إلى نقطة', en: 'Point to point' },
    description: { ar: 'مرسل واحد ومستقبل واحد على بعد 20 م مع حساس ومراقب تسلسلي.', en: 'One sender and one receiver 20 m apart, with a sensor and a serial monitor.' },
    build: () => {
      const b = new Builder();
      const tx = b.add('transmitter', 'TX1', 12, 8, { gen: { enabled: false } }), rx = b.add('receiver', 'RX1', 32, 8);
      const s = b.add('sensor', 'SENSOR1', 12, 18), m = b.add('serial_monitor', 'SERIAL1', 32, 18);
      return b.rf(tx, rx).wire(s, tx).wire(rx, m).net;
    },
  },
  {
    id: 'multi-receiver', title: { ar: 'شبكة متعددة المستقبلات', en: 'Multiple receivers' },
    description: { ar: 'مرسل يتناوب على ثلاثة مستقبلات، ومرسل آخر يبث للجميع دون ACK.', en: 'One sender takes turns between three receivers; another broadcasts to all without ACK.' },
    build: () => {
      const b = new Builder();
      const tx = b.add('transmitter', 'TX1', 8, 15, { gen: { intervalMs: 300 } });
      for (let i = 0; i < 3; i++) b.rf(tx, b.add('receiver', `RX${i + 1}`, 30, 3 + i * 12));
      b.add('transmitter', 'BEACON', 8, 30, { gen: { destination: 'broadcast', intervalMs: 1000, format: 'text', literal: 'beacon' } });
      return b.net;
    },
  },
  {
    id: 'star', title: { ar: 'شبكة نجمية', en: 'Star topology' },
    description: { ar: 'خمس عقد ترسل إلى بوابة واحدة، كل منها على أنبوب مستقل (1 إلى 5).', en: 'Five nodes report to one gateway, each on its own pipe (1 to 5).' },
    build: () => {
      const b = new Builder();
      const gw = b.add('gateway', 'GATEWAY', 26, 20);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * 2 * Math.PI - Math.PI / 2;
        b.rf(b.add('transmitter', `NODE${i + 1}`, 26 + 20 * Math.cos(a), 20 + 17 * Math.sin(a), { gen: { intervalMs: 500 } }), gw, i + 1);
      }
      return b.net;
    },
  },
  {
    id: 'many-to-many', title: { ar: 'عدة مرسلات ومستقبلات', en: 'Many senders and receivers' },
    description: { ar: 'ثلاثة أزواج على القناة نفسها، إضافة إلى عقدتين ثنائيتي الاتجاه.', en: 'Three pairs share a channel, plus two bidirectional nodes.' },
    build: () => {
      const b = new Builder();
      for (let i = 0; i < 3; i++) b.rf(b.add('transmitter', `TX${i + 1}`, 6, 4 + i * 9, { gen: { intervalMs: 100 } }), b.add('receiver', `RX${i + 1}`, 24, 4 + i * 9));
      const x = b.add('bidirectional', 'BIDI1', 40, 6, { gen: { enabled: true, intervalMs: 200 } }), y = b.add('bidirectional', 'BIDI2', 40, 22, { gen: { enabled: true, intervalMs: 200 } });
      return b.rf(x, y).rf(y, x).net;
    },
  },
  {
    id: 'range', title: { ar: 'اختبار مدى الاتصال', en: 'Range test' },
    description: { ar: 'مستقبلات على مسافات متزايدة عند ‎-18 dBm. القريبة تستقبل والبعيدة لا.', en: 'Receivers at growing distances at −18 dBm. Near ones receive, far ones do not.' },
    build: () => {
      const b = new Builder();
      const tx = b.add('transmitter', 'TX1', 2, 12, { radio: { txPower: -18, arc: 3 }, gen: { intervalMs: 100 } });
      [5, 7.5, 8.5, 12, 20].forEach((d, i) => b.rf(tx, b.add('receiver', `RX_${d}m`, 2 + Math.sqrt(d * d - ((i - 2) * 2) ** 2), 12 + (i - 2) * 2)));
      b.net.nodes.forEach((n) => { n.x *= 3; n.y *= 3; });
      b.net.environment.metersPerPixel /= 3;
      return b.net;
    },
  },
  {
    id: 'packet-loss', title: { ar: 'اختبار فقدان الحزم', en: 'Packet loss' },
    description: { ar: 'فقد إضافي مفروض 30% دون إعادة إرسال ولا ACK، لقياس الفقد مباشرة.', en: '30 % imposed loss with no ACK and no retries, so the loss shows directly.' },
    build: () => {
      const b = new Builder({ forcedLossPct: 30 });
      const plain = { autoAck: false, dynamicPayload: false, arc: 0 };
      return b.rf(b.add('transmitter', 'TX1', 12, 10, { radio: plain, gen: { intervalMs: 50 } }), b.add('receiver', 'RX1', 30, 10, { radio: plain })).net;
    },
  },
  {
    id: 'congestion', title: { ar: 'اختبار ازدحام القناة', en: 'Channel congestion' },
    description: { ar: 'ستة مرسلات سريعة على قناة واحدة بمعدل 250 Kbps: تصادمات وإعادات إرسال.', en: 'Six fast senders on one channel at 250 kbps: collisions and retries.' },
    build: () => {
      const b = new Builder();
      const gw = b.add('gateway', 'GATEWAY', 26, 20, { radio: { dataRate: '250K' } });
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * 2 * Math.PI;
        b.rf(b.add('transmitter', `TX${i + 1}`, 26 + 19 * Math.cos(a), 20 + 16 * Math.sin(a), { radio: { dataRate: '250K', arc: 3 }, gen: { intervalMs: 20, format: 'random-bytes', sizeBytes: 24 } }), gw, (i % 5) + 1);
      }
      return b.net;
    },
  },
  {
    id: 'channel-mismatch', title: { ar: 'اختلاف القنوات', en: 'Different channels' },
    description: { ar: 'مستقبل على القناة 76 وآخر على 90. الثاني لا يستقبل شيئاً.', en: 'One receiver on channel 76, one on 90. The second hears nothing.' },
    build: () => {
      const b = new Builder();
      const tx = b.add('transmitter', 'TX1', 10, 14, { radio: { arc: 3 }, gen: { intervalMs: 300 } });
      return b.rf(tx, b.add('receiver', 'RX_CH76', 30, 6)).rf(tx, b.add('receiver', 'RX_CH90', 30, 22, { radio: { channel: 90 } })).net;
    },
  },
  {
    id: 'address-mismatch', title: { ar: 'اختلاف العناوين', en: 'Different addresses' },
    description: { ar: 'الوصلة الثانية مبرمجة بعنوان خاطئ. تصل الإشارة ولا تُقبل الحزمة.', en: 'The second link is programmed with a wrong address: the signal arrives, the packet is not accepted.' },
    build: () => {
      const b = new Builder();
      const tx = b.add('transmitter', 'TX1', 10, 14, { radio: { arc: 3 }, gen: { intervalMs: 300 } });
      return b.rf(tx, b.add('receiver', 'RX_OK', 30, 6)).rf(tx, b.add('receiver', 'RX_WRONG', 30, 22), 1, 'DEADBEEF01').net;
    },
  },
  {
    id: 'auto-ack', title: { ar: 'اختبار Auto ACK', en: 'Auto ACK' },
    description: { ar: 'ثلاثة أزواج: ACK مع حمولة، ومستقبل لا يرد بـ ACK، واتصال دون ACK.', en: 'Three pairs: ACK with payload, a receiver that never acknowledges, and no ACK at all.' },
    build: () => {
      const b = new Builder();
      const gen = { intervalMs: 400 };
      b.rf(b.add('transmitter', 'TX_ACKPL', 8, 5, { radio: { ackPayload: true }, gen }), b.add('receiver', 'RX_ACKPL', 28, 5, { radio: { ackPayload: true }, hw: { ackPayloadText: 'pong' } }));
      const st = { dynamicPayload: false, arc: 3 };
      b.rf(b.add('transmitter', 'TX_WAITS', 8, 16, { radio: st, gen }), b.add('receiver', 'RX_SILENT', 28, 16, { radio: { ...st, autoAck: false } }));
      const off = { autoAck: false, dynamicPayload: false, arc: 0 };
      return b.rf(b.add('transmitter', 'TX_NOACK', 8, 27, { radio: off, gen }), b.add('receiver', 'RX_NOACK', 28, 27, { radio: off })).net;
    },
  },
  {
    id: 'auto-retransmit', title: { ar: 'اختبار Auto Retransmission', en: 'Auto retransmission' },
    description: { ar: 'الفقد نفسه 40% على زوجين: الأول دون إعادة إرسال والثاني بـ 15 محاولة.', en: 'The same 40 % loss on two pairs: one without retries, one with 15.' },
    build: () => {
      const b = new Builder({ forcedLossPct: 40 });
      b.rf(b.add('transmitter', 'TX_ARC0', 10, 6, { radio: { arc: 0 }, gen: { intervalMs: 100 } }), b.add('receiver', 'RX_ARC0', 30, 6));
      return b.rf(b.add('transmitter', 'TX_ARC15', 10, 20, { radio: { arc: 15, channel: 100 }, gen: { intervalMs: 100 } }), b.add('receiver', 'RX_ARC15', 30, 20, { radio: { channel: 100 } })).net;
    },
  },
  {
    id: 'node-failure', title: { ar: 'انقطاع عقدة أثناء التشغيل', en: 'Node failure' },
    description: { ar: 'ينطفئ RX1 بعد 5 ثوانٍ ولا يعود، بينما يستمر RX2.', en: 'RX1 loses power after 5 s and stays off while RX2 carries on.' },
    build: () => {
      const b = new Builder();
      const tx = b.add('transmitter', 'TX1', 10, 14, { gen: { intervalMs: 200 } }), r1 = b.add('receiver', 'RX1', 30, 6);
      return b.rf(tx, r1).rf(tx, b.add('receiver', 'RX2', 30, 22)).at(5000, r1, 'power_off').net;
    },
  },
  {
    id: 'reconnect', title: { ar: 'إعادة الاتصال', en: 'Reconnection' },
    description: { ar: 'ينطفئ المستقبل عند 4 ث ويعود عند 8 ث، فيستأنف الاتصال.', en: 'The receiver goes off at 4 s and returns at 8 s; communication resumes.' },
    build: () => {
      const b = new Builder();
      const rx = b.add('receiver', 'RX1', 30, 12);
      return b.rf(b.add('transmitter', 'TX1', 10, 12, { gen: { intervalMs: 200 } }), rx).at(4000, rx, 'power_off').at(8000, rx, 'power_on').net;
    },
  },
  {
    id: 'multi-channel', title: { ar: 'تداخل قنوات متعددة', en: 'Multi-channel interference' },
    description: { ar: 'أزواج على القنوات 60 و61 و70 بسرعة 2 Mbps. المتجاورة تتداخل والبعيدة لا.', en: 'Pairs on channels 60, 61 and 70 at 2 Mbps. Neighbours interfere, the distant one does not.' },
    build: () => {
      const b = new Builder();
      [60, 61, 70].forEach((channel, i) => {
        const radio = { channel, dataRate: '2M' as const, arc: 2, ard: 500 };
        // Receivers sit close to the other pairs' senders, which is the unfavourable case.
        b.rf(b.add('transmitter', `TX_CH${channel}`, i % 2 ? 30 : 8, 5 + i * 9, { radio, gen: { intervalMs: 1, format: 'random-bytes', sizeBytes: 32 } }), b.add('receiver', `RX_CH${channel}`, i % 2 ? 8 : 30, 5 + i * 9, { radio }));
      });
      return b.net;
    },
  },
];

/** Demo project: a board with a script, a sensor, an actuator, a gateway and an analyzer. */
export function buildDemoProject(): Network {
  const b = new Builder({ shadowingSigmaDb: 3 });
  const uno = b.add('arduino_uno', 'UNO1', 4, 4, {
    script: `// Reads the wired sensor and reports to the gateway.
function setup(radio) {
  radio.begin();
  radio.openWritingPipe("GATEWAY");
  radio.stopListening();
}

function loop(radio) {
  const t = sensors.read("temperature");
  if (t !== undefined) {
    radio.write({ t: t, up: millis() });
  }
  if (radio.lastWriteOk() === false) {
    Serial.println("previous write was not acknowledged");
  }
  delay(500);
}
`,
  });
  const radio = b.add('nrf24l01p', 'NODE2', 17, 4), sensor = b.add('sensor', 'SENSOR1', 4, 16, { gen: { intervalMs: 400 } });
  const gw = b.add('gateway', 'GATEWAY', 38, 12), relay = b.add('actuator', 'DISPLAY1', 52, 4), mon = b.add('serial_monitor', 'SERIAL1', 52, 14);
  const tx = b.add('transmitter', 'WEATHER', 17, 18, { gen: { intervalMs: 700 } }), far = b.add('transmitter', 'REMOTE', 17, 30, { radio: { dataRate: '1M', txPower: -12 }, gen: { intervalMs: 900, format: 'text', literal: 'hello' } });
  b.add('analyzer', 'ANALYZER1', 38, 26);
  b.wire(uno, radio).wire(sensor, uno).wire(gw, relay).wire(gw, mon);
  return b.rf(radio, gw, 1).rf(tx, gw, 2).rf(far, gw, 3).net;
}
