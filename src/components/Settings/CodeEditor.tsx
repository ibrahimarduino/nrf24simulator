import { useEffect, useRef } from 'react';
import { basicSetup, EditorView } from 'codemirror';
import { javascript } from '@codemirror/lang-javascript';
import { oneDark } from '@codemirror/theme-one-dark';
import { useUi } from '../../store/ui';

export function CodeEditor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const host = useRef<HTMLDivElement>(null), change = useRef(onChange), initial = useRef(value), theme = useUi((s) => s.theme);
  change.current = onChange;
  useEffect(() => {
    const view = new EditorView({ doc: initial.current, parent: host.current!, extensions: [basicSetup, javascript(), ...(theme === 'dark' ? [oneDark] : []), EditorView.updateListener.of((u) => { if (u.docChanged) { initial.current = u.state.doc.toString(); change.current(initial.current); } })] });
    return () => view.destroy();
  }, [theme]);
  return <div ref={host} dir="ltr" className="h-[380px] border border-line rounded overflow-hidden select-text" data-testid="code-editor" />;
}
