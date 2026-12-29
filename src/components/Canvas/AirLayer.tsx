import { useEffect, useRef } from 'react';
import { ViewportPortal, useReactFlow } from '@xyflow/react';
import { useSim } from '../../store/simulation';

const MAX_PARTICLES = 40, DURATION = 420;

/** Moving dots for frames the engine put on the air. Drawn outside React for speed. */
export function AirLayer() {
  const host = useRef<HTMLDivElement>(null), flow = useReactFlow();
  useEffect(() => useSim.subscribe((s, old) => {
    if (s.air === old.air || !s.air.length || !host.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const pos = (id: string) => { const n = flow.getInternalNode(id); return n && { x: n.internals.positionAbsolute.x + (n.measured.width ?? 0) / 2, y: n.internals.positionAbsolute.y + (n.measured.height ?? 0) / 2 }; };
    for (const e of s.air) {
      if (host.current.childElementCount >= MAX_PARTICLES) break;
      const a = pos(e.from), b = e.to ? pos(e.to) : null;
      if (!a || !b) continue;
      const el = document.createElement('i');
      el.className = 'particle';
      el.style.background = !e.ok ? 'var(--bad)' : e.kind === 'ACK' ? 'var(--ok)' : 'var(--busy)';
      if (e.kind === 'ACK') el.style.borderRadius = '2px';
      host.current.append(el);
      // Lost frames stop before reaching the receiver.
      const k = e.ok ? 1 : 0.7;
      const anim = el.animate([{ transform: `translate(${a.x}px,${a.y}px)` }, { transform: `translate(${a.x + (b.x - a.x) * k}px,${a.y + (b.y - a.y) * k}px)`, opacity: e.ok ? 1 : 0.2 }], { duration: DURATION, easing: 'ease-out' });
      anim.onfinish = anim.oncancel = () => el.remove();
    }
  }), [flow]);
  return <ViewportPortal><div ref={host} className="absolute top-0 left-0" style={{ zIndex: 1500 }} /></ViewportPortal>;
}
