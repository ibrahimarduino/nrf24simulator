import { useState } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useReactFlow } from '@xyflow/react';
import { CATALOG, type Category } from '../../nodes/catalog';
import { useProject } from '../../store/project';
import { useUi } from '../../store/ui';
import { useT } from '../../i18n';
import { IconButton, TextInput } from '../common/ui';
import { KindIcon } from '../common/KindIcon';
import { DRAG_TYPE } from '../Canvas/Canvas';

const CATEGORIES: Category[] = ['modules', 'roles', 'boards', 'peripherals', 'tools'];
export function Library() {
  const t = useT(), { sidebarOpen, set, lang } = useUi(), flow = useReactFlow();
  const [q, setQ] = useState('');
  const flip = lang === 'ar' ? '-scale-x-100' : '';
  if (!sidebarOpen) return <aside className="w-11 border-e border-line bg-panel p-1.5"><IconButton label={t('expand')} onClick={() => set({ sidebarOpen: true })}><PanelLeftOpen size={17} className={flip} /></IconButton></aside>;
  const add = (kind: (typeof CATALOG)[number]['kind']) => {
    const r = document.querySelector('[data-testid=canvas]')!.getBoundingClientRect(), n = useProject.getState().network.nodes.length;
    const p = flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    useProject.getState().addNode(kind, Math.round(p.x / 20) * 20 - 100 + (n % 5) * 40, Math.round(p.y / 20) * 20 - 60 + (n % 5) * 40);
  };
  return (
    <aside className="w-56 border-e border-line bg-panel flex flex-col min-h-0" aria-label={t('library')}>
      <div className="flex items-center justify-between ps-3 pe-1.5 h-11"><h2 className="font-semibold">{t('library')}</h2><IconButton label={t('collapse')} onClick={() => set({ sidebarOpen: false })}><PanelLeftClose size={17} className={flip} /></IconButton></div>
      <div className="px-3 pb-2"><TextInput value={q} onChange={setQ} placeholder={t('search')} /></div>
      <div className="flex-1 overflow-y-auto px-3 pb-3">
        {CATEGORIES.map((c) => {
          const items = CATALOG.filter((e) => e.category === c && `${t(`k_${e.kind}`)} ${e.kind}`.toLowerCase().includes(q.trim().toLowerCase()));
          return items.length > 0 && <section key={c} className="mb-3"><h3 className="text-[12px] text-muted mb-1">{t(`cat_${c}`)}</h3>
            {items.map((e) => <div key={e.kind} role="button" tabIndex={0} draggable data-testid={`lib-${e.kind}`} className="flex items-center gap-2 h-8 px-1.5 -mx-1.5 rounded cursor-grab hover:bg-raised"
              onDragStart={(ev) => { ev.dataTransfer.setData(DRAG_TYPE, e.kind); ev.dataTransfer.effectAllowed = 'copy'; }} onDoubleClick={() => add(e.kind)} onKeyDown={(ev) => { if (ev.key === 'Enter') add(e.kind); }}>
              <span className="text-muted"><KindIcon kind={e.kind} /></span><span className="truncate">{t(`k_${e.kind}`)}</span></div>)}
          </section>;
        })}
      </div>
      <p className="px-3 py-2 text-[12px] leading-5 text-muted border-t border-line">{t('dragHint')}</p>
    </aside>
  );
}
