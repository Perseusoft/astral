import { type Component, Show, createSignal, onMount, onCleanup } from 'solid-js';
import { notesStore } from '../../store/notes';
import { selectionStore } from '../../store/selection';
import { openNoteAssistant } from '../shell/NoteAssistant';
import { t } from '../../i18n';

/**
 * Floating toolbar that appears when the user selects text inside a panel.
 * Offers: Copy (+ multi-clipboard), Note, Todo, Ask AI.
 */
const SelectionToolbar: Component = () => {
  const [visible, setVisible] = createSignal(false);
  const [pos, setPos] = createSignal({ x: 0, y: 0 });
  const [text, setText] = createSignal('');
  const [sourceTitle, setSourceTitle] = createSignal('');
  const [feedback, setFeedback] = createSignal('');

  function showFeedback(msg: string) {
    setFeedback(msg);
    setTimeout(() => setFeedback(''), 1200);
  }

  /** Shared guard: is there a real (non-collapsed, ≥3 char) selection inside a floating panel? */
  function activeSelectionInPanel() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return null;
    const selected = sel.toString().trim();
    if (selected.length < 3) return null;
    const anchor = sel.anchorNode?.parentElement;
    const panel = anchor?.closest('.astral-floating-panel');
    if (!panel) return null;
    return { sel, selected, panel };
  }

  function showToolbarFor(selected: string, panel: Element, at: { x: number; y: number }) {
    const titleEl = panel.querySelector('[style*="font-size"]')?.textContent ?? '';
    setText(selected);
    setSourceTitle(titleEl.slice(0, 80));
    setPos(at);
    setVisible(true);
  }

  function handleMouseUp() {
    const active = activeSelectionInPanel();
    if (!active) {
      // Delay hide so button clicks can fire first
      setTimeout(() => {
        const sel2 = window.getSelection();
        if (!sel2 || sel2.isCollapsed) setVisible(false);
      }, 200);
      return;
    }

    // Get position from selection range
    const range = active.sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    showToolbarFor(active.selected, active.panel, { x: rect.left + rect.width / 2, y: rect.top - 8 });
  }

  /** Right-click on selected text shows our menu instead of the WebView's native one. */
  function handleContextMenu(e: MouseEvent) {
    const active = activeSelectionInPanel();
    if (!active) return; // no selection — let the native menu through elsewhere
    e.preventDefault();
    showToolbarFor(active.selected, active.panel, { x: e.clientX, y: e.clientY });
  }

  function handleCopy() {
    navigator.clipboard.writeText(text()).catch(() => {});
    notesStore.addClipboard(text(), { sourceTitle: sourceTitle() });
    showFeedback(t('selection.copied'));
    window.getSelection()?.removeAllRanges();
    setTimeout(() => setVisible(false), 800);
  }

  function handleNote() {
    const selectedText = text();
    const source = sourceTitle();
    window.getSelection()?.removeAllRanges();
    setVisible(false);
    openNoteAssistant({ type: 'note', text: selectedText, sourceTitle: source });
  }

  function handleTodo() {
    const selectedText = text();
    const source = sourceTitle();
    window.getSelection()?.removeAllRanges();
    setVisible(false);
    openNoteAssistant({ type: 'todo', text: selectedText, sourceTitle: source });
  }

  function handleAskAI() {
    // Create a temporary DataItem to put into selection store
    const fakeItem = {
      id: `sel-${Date.now()}`,
      serviceId: 'astral',
      uadpType: 'uadp:text_selection',
      data: { title: sourceTitle() || t('note.selected_text'), body: text(), summary: text().slice(0, 200) },
      receivedAt: Date.now(),
    };
    selectionStore.toggle('', fakeItem as any);
    window.getSelection()?.removeAllRanges();
    setVisible(false);
  }

  onMount(() => {
    document.addEventListener('mouseup', handleMouseUp);
    document.addEventListener('contextmenu', handleContextMenu);
    onCleanup(() => {
      document.removeEventListener('mouseup', handleMouseUp);
      document.removeEventListener('contextmenu', handleContextMenu);
    });
  });

  return (
    <Show when={visible()}>
      <div
        // Floats over the canvas; hide any native webview it crosses
        // (store/native-occlusion.ts).
        data-native-occluder
        style={{
          position: 'fixed',
          left: `${pos().x}px`,
          top: `${pos().y}px`,
          transform: 'translate(-50%, -100%)',
          display: 'flex', "align-items": 'center', gap: '2px',
          padding: '4px 6px',
          background: 'var(--panel-bg)',
          "backdrop-filter": 'var(--panel-blur)',
          border: '1px solid rgba(255,184,77,0.35)',
          "border-radius": '10px',
          "box-shadow": 'var(--shadow-panel), 0 0 0 1px rgba(255,122,61,0.1)',
          "z-index": '9999',
          "user-select": 'none',
          animation: 'popover-up 150ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        onMouseDown={(e) => e.preventDefault()} // prevent losing selection
      >
        <Show when={feedback()}>
          <span style={{
            "font-size": '10px', "font-weight": '600', color: '#22c55e',
            padding: '0 8px',
          }}>
            {feedback()}
          </span>
        </Show>
        <Show when={!feedback()}>
          <TBtn label={t('selection.copy')} tip={t('selection.copy_tip')} onClick={handleCopy}
            icon={<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>} />
          <TBtn label={t('selection.note')} tip={t('selection.note_tip')} onClick={handleNote}
            icon={<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/></svg>} />
          <TBtn label={t('selection.todo')} tip={t('selection.todo_tip')} onClick={handleTodo}
            icon={<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/></svg>} />
          <div style={{ width: '1px', height: '16px', background: 'var(--border-subtle)', margin: '0 2px' }} />
          <TBtn label={t('selection.ask_ai')} tip={t('selection.ask_ai_tip')} onClick={handleAskAI}
            icon={<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/></svg>} />
        </Show>
      </div>
    </Show>
  );
};

const TBtn: Component<{ label: string; tip?: string; icon: any; onClick: () => void }> = (props) => (
  <button
    onClick={props.onClick}
    title={props.tip ?? props.label}
    aria-label={props.label}
    style={{
      display: 'flex', "align-items": 'center', gap: '4px',
      padding: '5px 8px', "border-radius": '7px',
      background: 'transparent', border: 'none',
      color: 'var(--text-secondary)', cursor: 'pointer',
      "font-size": '10px', "font-weight": '500',
      transition: 'all 100ms ease',
    }}
    onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--border-subtle)'; e.currentTarget.style.color = 'var(--text-primary)'; }}
    onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-secondary)'; }}
  >
    {props.icon}
    {props.label}
  </button>
);

export default SelectionToolbar;
