import { type Component, Show, createSignal, For } from 'solid-js';
import { notesStore } from '../../store/notes';
import { runAgentAction, type AgentAction } from '../../lib/agent-action';
import { workspaceOpen, setWorkspaceOpen } from '../../store/workspace';
import { t } from '../../i18n';

export interface NoteAssistantData {
  type: 'note' | 'todo';
  text: string;
  sourceTitle: string;
}

// Global signal — set from SelectionToolbar, read from here
const [assistantData, setAssistantData] = createSignal<NoteAssistantData | null>(null);
const [aiResponse, setAiResponse] = createSignal('');
const [loading, setLoading] = createSignal(false);

export function openNoteAssistant(data: NoteAssistantData) {
  setAssistantData(data);
  setAiResponse('');
  setLoading(false);
}

export function closeNoteAssistant() {
  setAssistantData(null);
  setAiResponse('');
  setLoading(false);
}

const NoteAssistant: Component = () => {
  const [input, setInput] = createSignal('');

  const data = () => assistantData();
  const isNote = () => data()?.type === 'note';

  function handleJustSave() {
    const d = data();
    if (!d) return;
    if (d.type === 'note') {
      notesStore.addNote(d.text, { sourceTitle: d.sourceTitle });
    } else {
      notesStore.addTodo(d.text, { sourceTitle: d.sourceTitle });
    }
    if (!workspaceOpen()) setWorkspaceOpen(true);
    closeNoteAssistant();
  }

  // Canned quick-action buttons pass a fixed instruction → 'summarize' (the
  // gateway's structured brief prompt fits those). The free-text box has no
  // fixed prompt → the user is asking an open question, so use 'ask' (the
  // gateway's Q&A prompt actually answers in depth instead of being terse).
  async function handleAsk(prompt?: string, action: AgentAction = prompt ? 'summarize' : 'ask') {
    const d = data();
    if (!d) return;
    const question = prompt ?? input().trim();
    if (!question) return;
    setInput('');
    setLoading(true);

    // Save raw first
    if (d.type === 'note') {
      notesStore.addNote(d.text, { sourceTitle: d.sourceTitle });
    } else {
      notesStore.addTodo(d.text, { sourceTitle: d.sourceTitle });
    }

    try {
      const fakeItem = {
        id: `${d.type}-${Date.now()}`,
        serviceId: 'astral',
        uadpType: `uadp:${d.type}`,
        data: { title: d.sourceTitle || t('note.selected_text'), body: d.text },
        receivedAt: Date.now(),
      };
      await runAgentAction(action, [fakeItem as any], { customPrompt: question });
    } catch (e) {
      console.error('[note-assistant]', e);
    } finally {
      setLoading(false);
      if (!workspaceOpen()) setWorkspaceOpen(true);
      closeNoteAssistant();
    }
  }

  // Astral can't yet execute structured actions (create a real calendar event,
  // etc.) from these quick prompts — asking for "calendar-ready" or structured
  // fields tempts the model into emitting raw JSON, which just gets dumped as
  // text in the panel. Keep every prompt explicitly plain-text/markdown until
  // there's a renderer that can parse and act on structured output.
  // The prompts are localized too: they decide what language the answer comes
  // back in, so a Spanish user gets a Spanish summary rather than an English one.
  const plainTextSuffix = () => ' ' + t('note.prompt.plain_text_suffix');
  const ask = (key: string) => () => handleAsk(t(key) + plainTextSuffix());
  const quickActions = () => assistantData()?.type === 'todo'
    ? [
      { label: t('note.action.just_save'), tip: t('note.tip.just_save'), action: handleJustSave },
      { label: t('note.action.deadline'), tip: t('note.tip.deadline'), action: ask('note.prompt.deadline') },
      { label: t('note.action.reminder'), tip: t('note.tip.reminder'), action: ask('note.prompt.reminder_todo') },
    ]
    : [
      { label: t('note.action.just_save'), tip: t('note.tip.just_save'), action: handleJustSave },
      { label: t('note.action.format'), tip: t('note.tip.format'), action: ask('note.prompt.format') },
      { label: t('note.action.summarize'), tip: t('note.tip.summarize'), action: ask('note.prompt.summarize') },
      { label: t('note.action.reminder'), tip: t('note.tip.reminder'), action: ask('note.prompt.reminder_note') },
    ];

  return (
    <Show when={data()}>
      <div data-native-shell style={{
        position: 'relative',
        "margin-bottom": '-1px',
        display: 'flex', "flex-direction": 'column',
        "max-width": '780px', width: '100%',
        "align-self": 'center',
        animation: 'popover-up 200ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}>
        <div style={{
          background: 'var(--surface-1)',
          border: '1px solid rgba(255,184,77,0.25)',
          "border-bottom": 'none',
          "border-radius": '14px 14px 0 0',
          overflow: 'hidden',
        }}>
          {/* Header */}
          <div style={{
            display: 'flex', "align-items": 'center', gap: '8px',
            padding: '10px 14px',
            background: 'rgba(255,184,77,0.06)',
            "border-bottom": '1px solid rgba(255,184,77,0.12)',
          }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#FFB84D" stroke-width="2">
              {isNote()
                ? <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8" />
                : <path d="M9 11l3 3L22 4M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11" />
              }
            </svg>
            <span style={{ "font-size": '12px', "font-weight": '600', color: '#FFB84D', flex: '1' }}>
              {isNote() ? t('note.title.note') : t('note.title.todo')}
            </span>
            <Show when={data()?.sourceTitle}>
              <span style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>
                {t('note.from', { source: data()!.sourceTitle })}
              </span>
            </Show>
            <button
              onClick={closeNoteAssistant}
              title={t('note.close')}
              aria-label={t('note.close')}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-ghost)', display: 'flex' }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Selected text preview */}
          <div style={{
            padding: '10px 14px',
            "max-height": '80px', overflow: 'auto',
            "font-size": '12px', "line-height": '1.5',
            color: 'var(--text-secondary)',
            "border-bottom": '1px solid var(--border-subtle)',
            "font-style": 'italic',
          }}>
            "{data()!.text.length > 200 ? data()!.text.slice(0, 200) + '…' : data()!.text}"
          </div>

          {/* Quick actions */}
          <Show when={!loading()}>
            <div style={{
              display: 'flex', "flex-wrap": 'wrap', gap: '6px',
              padding: '10px 14px',
              "border-bottom": '1px solid var(--border-subtle)',
            }}>
              <span style={{ "font-size": '10px', color: 'var(--text-ghost)', "align-self": 'center', "margin-right": '4px' }}>
                {t('note.quick')}
              </span>
              <For each={quickActions()}>
                {(qa) => (
                  <button
                    onClick={qa.action}
                    title={qa.tip}
                    style={{
                      padding: '4px 10px', "border-radius": '999px',
                      background: 'var(--surface-2)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-secondary)',
                      cursor: 'pointer', "font-size": '10px', "font-weight": '500',
                      transition: 'all 120ms ease',
                    }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,184,77,0.12)'; e.currentTarget.style.borderColor = 'rgba(255,184,77,0.3)'; e.currentTarget.style.color = '#FFB84D'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'var(--surface-2)'; e.currentTarget.style.borderColor = 'var(--border-subtle)'; e.currentTarget.style.color = 'var(--text-secondary)'; }}
                  >
                    {qa.label}
                  </button>
                )}
              </For>
            </div>

            {/* Custom instruction input */}
            <div style={{
              display: 'flex', "align-items": 'center', gap: '8px',
              padding: '8px 14px',
            }}>
              <input
                type="text"
                placeholder={isNote() ? t('note.placeholder.note') : t('note.placeholder.todo')}
                value={input()}
                onInput={(e) => setInput(e.currentTarget.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleAsk(); if (e.key === 'Escape') closeNoteAssistant(); }}
                style={{
                  flex: '1', background: 'transparent', border: 'none', outline: 'none',
                  color: 'var(--text-primary)', "font-size": '12px',
                }}
              />
              <Show when={input().trim()}>
                <button
                  onClick={() => handleAsk()}
                  title={t('note.ask')}
                  aria-label={t('note.ask')}
                  style={{
                    width: '26px', height: '26px', "border-radius": '50%',
                    background: '#FFB84D', border: 'none', color: '#000',
                    cursor: 'pointer', display: 'flex', "align-items": 'center', "justify-content": 'center',
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                    <path d="M22 2L11 13M22 2l-7 20-4-9-9-4z" />
                  </svg>
                </button>
              </Show>
            </div>
          </Show>

          {/* Loading state */}
          <Show when={loading()}>
            <div style={{
              padding: '14px',
              display: 'flex', "align-items": 'center', gap: '8px',
              "font-size": '12px', color: 'var(--text-muted)',
            }}>
              <span style={{
                width: '6px', height: '6px', "border-radius": '50%',
                background: '#FFB84D', animation: 'pulse 1.1s ease-in-out infinite',
              }} />
              {isNote() ? t('note.processing.note') : t('note.processing.todo')}
            </div>
          </Show>
        </div>
      </div>
    </Show>
  );
};

export default NoteAssistant;
