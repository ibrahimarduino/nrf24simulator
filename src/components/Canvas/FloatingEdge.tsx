import { memo } from 'react';
import { BaseEdge, EdgeLabelRenderer, useInternalNode, type Edge, type EdgeProps, type InternalNode } from '@xyflow/react';

export type FloatingFlowEdge = Edge<{ color: string; dashed: boolean; wire: boolean; label?: string; offset: number; muted?: boolean }, 'floating'>;

const centre = (n: InternalNode) => ({ x: n.internals.positionAbsolute.x + (n.measured.width ?? 0) / 2, y: n.internals.positionAbsolute.y + (n.measured.height ?? 0) / 2 });
/** Where the line between two node centres leaves the first node's rectangle. */
function border(n: InternalNode, to: { x: number; y: number }, off: { x: number; y: number }) {
  const c = centre(n), w = (n.measured.width ?? 0) / 2 + 3, h = (n.measured.height ?? 0) / 2 + 3;
  const dx = to.x - c.x || 0.01, dy = to.y - c.y || 0.01;
  const k = Math.min(w / Math.abs(dx), h / Math.abs(dy), 1);
  return { x: c.x + dx * k + off.x, y: c.y + dy * k + off.y };
}

export const FloatingEdge = memo(function FloatingEdge({ id, source, target, data, selected, markerEnd }: EdgeProps<FloatingFlowEdge>) {
  const a = useInternalNode(source), b = useInternalNode(target);
  if (!a || !b || !data) return null;
  const ca = centre(a), cb = centre(b), len = Math.hypot(cb.x - ca.x, cb.y - ca.y) || 1;
  // Opposite directions run side by side instead of on top of each other.
  const off = { x: (-(cb.y - ca.y) / len) * data.offset, y: ((cb.x - ca.x) / len) * data.offset };
  const s = border(a, cb, off), e = border(b, ca, off);
  return (
    <>
      <BaseEdge id={id} path={`M ${s.x} ${s.y} L ${e.x} ${e.y}`} markerEnd={data.wire ? undefined : markerEnd} interactionWidth={data.muted ? 0 : 16}
        style={{ stroke: selected ? 'var(--accent)' : data.color, strokeWidth: selected ? 2.5 : data.wire ? 2 : 1.75, strokeDasharray: data.dashed ? '6 5' : undefined, opacity: data.muted ? 0.65 : 1 }} />
      {data.label && <EdgeLabelRenderer><div className="absolute px-1.5 rounded bg-panel border border-line text-[11px] leading-4 text-fg pointer-events-none whitespace-nowrap" dir="auto" style={{ transform: `translate(-50%,-50%) translate(${(s.x + e.x) / 2 + off.x * 1.5}px,${(s.y + e.y) / 2 + off.y * 1.5}px)` }}>{data.label}</div></EdgeLabelRenderer>}
    </>
  );
});
