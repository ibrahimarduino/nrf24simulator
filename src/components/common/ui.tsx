import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CircleHelp, X } from 'lucide-react';
import { ltr, useT } from '../../i18n';

/** Tooltip shown on hover and keyboard focus, kept inside the window. */
export function Tip({ text, children, className = '' }: { text: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null), id = useId();
  const [at, setAt] = useState<{ x: number; y: number; up: boolean } | null>(null);
  const show = () => {
    const r = ref.current!.getBoundingClientRect();
    const up = r.bottom + 90 > innerHeight;
    setAt({ x: Math.min(Math.max(r.left + r.width / 2, 135), innerWidth - 135), y: up ? r.top - 6 : r.bottom + 6, up });
  };
  return (
    <span ref={ref} className={`inline-flex ${className}`} onMouseEnter={show} onMouseLeave={() => setAt(null)} onFocus={show} onBlur={() => setAt(null)} onPointerDown={() => setAt(null)} aria-describedby={at ? id : undefined}>
      {children}
      {at && createPortal(<span role="tooltip" id={id} className="tooltip" style={{ left: at.x, top: at.y, transform: `translate(-50%, ${at.up ? '-100%' : '0'})` }}>{text}</span>, document.body)}
    </span>
  );
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'plain' | 'danger' };
export const Button = ({ variant = 'plain', className = '', ...p }: BtnProps) => <button type="button" {...p} className={`btn btn-${variant} ${className}`} />;
export const IconButton = ({ label, active, className = '', children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) => (
  <Tip text={label}><button type="button" aria-label={label} aria-pressed={active} {...p} className={`icon-btn ${active ? 'is-active' : ''} ${className}`}>{children}</button></Tip>
);

export function Field({ label, tip, children, wide }: { label: string; tip?: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`field ${wide ? 'col-span-full' : ''}`}>
      <span className="field-label">{label}{tip && <Tip text={tip}><span tabIndex={0} className="help" aria-label={tip}><CircleHelp size={13} /></span></Tip>}</span>
      {children}
    </label>
  );
}

/** Keeps what the user types; reports a value only when it is a number. */
export function NumberInput({ value, onChange, min, max, step, disabled }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; disabled?: boolean }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText((t) => (t.trim() !== '' && Number(t) === value ? t : String(value))); }, [value]);
  const n = Number(text);
  const bad = text.trim() === '' || !Number.isFinite(n) || (min !== undefined && n < min) || (max !== undefined && n > max);
  return <input dir="ltr" type="number" className="input" aria-invalid={bad} {...{ min, max, step, disabled }} value={text}
    onChange={(e) => { setText(e.target.value); const v = Number(e.target.value); if (e.target.value.trim() !== '' && Number.isFinite(v)) onChange(v); }}
    onBlur={() => { if (text.trim() === '') setText(String(value)); }} />;
}
export const TextInput = ({ value, onChange, ltr, invalid, ...p }: { value: string; onChange: (v: string) => void; ltr?: boolean; invalid?: boolean; maxLength?: number; placeholder?: string; disabled?: boolean; autoFocus?: boolean }) =>
  <input type="text" dir={ltr ? 'ltr' : 'auto'} spellCheck={false} className={`input ${ltr ? 'font-mono' : ''}`} aria-invalid={invalid} value={value} onChange={(e) => onChange(e.target.value)} {...p} />;

export function Select<T extends string | number>({ value, options, onChange, disabled, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; disabled?: boolean; label?: string }) {
  return <select className="input" aria-label={label} disabled={disabled} value={String(value)} onChange={(e) => onChange(options.find(([v]) => String(v) === e.target.value)![0])}>{options.map(([v, l]) => <option key={String(v)} value={String(v)}>{ltr(l)}</option>)}</select>;
}
export function Toggle({ value, onChange, label, tip, disabled }: { value: boolean; onChange: (v: boolean) => void; label: string; tip?: string; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-2 min-h-8">
      <button type="button" role="switch" aria-checked={value} aria-label={label} disabled={disabled} className="switch" onClick={() => onChange(!value)}><span /></button>
      <span className="text-[13px]">{label}</span>
      {tip && <Tip text={tip}><span tabIndex={0} className="help" aria-label={tip}><CircleHelp size={13} /></span></Tip>}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, size = 'md' }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' }) {
  const t = useT(), ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} className={`modal modal-${size}`} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header className="flex items-center justify-between px-5 h-12 border-b border-line shrink-0">
        <h2 className="font-semibold text-[15px] truncate">{title}</h2>
        <button type="button" className="icon-btn" aria-label={t('close')} onClick={onClose}><X size={17} /></button>
      </header>
      <div className="flex-1 min-h-0 overflow-auto p-5">{children}</div>
      {footer && <footer className="flex items-center gap-2 px-5 py-3 border-t border-line shrink-0">{footer}</footer>}
    </dialog>
  );
}
export const Tabs = <T extends string>({ value, tabs, onChange }: { value: T; tabs: [T, string][]; onChange: (v: T) => void }) => (
  <div role="tablist" className="flex gap-1 border-b border-line mb-4 overflow-x-auto">{tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={k === value} className="tab" onClick={() => onChange(k)}>{l}</button>)}</div>
);
export const Empty = ({ children }: { children: ReactNode }) => <div className="h-full min-h-24 grid place-items-center text-center text-muted text-[13px] p-6">{children}</div>;
/** Isolates left-to-right technical text inside Arabic. */
export const Ltr = ({ children, className = '' }: { children: ReactNode; className?: string }) => <bdi dir="ltr" className={className}>{children}</bdi>;
