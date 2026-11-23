import { Component, Show, createSignal } from 'solid-js';

interface Props {
  accent?: string;
  onSend?: (email: { to: string; subject: string; body: string }) => void;
  onDiscard?: () => void;
  prefill?: { to?: string; subject?: string; body?: string };
}

/**
 * EmailCompose — simulated email compose form.
 * Sends via UADP action confirmation flow (demo: simulates the send).
 */
export const EmailCompose: Component<Props> = (props) => {
  const accent = () => props.accent ?? '#ef4444';
  const [to, setTo] = createSignal(props.prefill?.to ?? '');
  const [subject, setSubject] = createSignal(props.prefill?.subject ?? '');
  const [body, setBody] = createSignal(props.prefill?.body ?? '');
  const [sending, setSending] = createSignal(false);
  const [sent, setSent] = createSignal(false);

  const canSend = () => to().trim() && subject().trim() && body().trim();

  const handleSend = () => {
    if (!canSend()) return;
    setSending(true);
    // Simulate send delay (in production this calls the UADP action endpoint)
    setTimeout(() => {
      setSending(false);
      setSent(true);
      props.onSend?.({ to: to(), subject: subject(), body: body() });
      // Auto-close after showing success
      setTimeout(() => props.onDiscard?.(), 1500);
    }, 1200);
  };

  const inputStyle = {
    width: '100%', padding: '8px 10px',
    "border-radius": '6px', border: '1px solid var(--border-subtle)',
    background: 'var(--bg)', color: 'var(--text-primary)',
    "font-size": 'calc(12px * var(--uadp-text-scale, 1))', outline: 'none',
    transition: 'border-color 150ms ease',
  };

  return (
    <div style={{
      "border-radius": '10px', border: '1px solid var(--border-subtle)',
      background: 'var(--surface-1, rgba(255,255,255,0.03))',
      display: 'flex', "flex-direction": 'column', overflow: 'hidden',
    }}>
      {/* Header */}
      <div style={{
        padding: '10px 14px', display: 'flex', "align-items": 'center', "justify-content": 'space-between',
        "border-bottom": '1px solid var(--border-subtle)',
        background: `${accent()}08`,
      }}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '6px' }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={accent()} stroke-width="1.5">
            <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/>
            <polyline points="22,6 12,13 2,6"/>
          </svg>
          <span style={{ "font-size": 'calc(12px * var(--uadp-text-scale, 1))', "font-weight": '600', color: 'var(--text-primary)' }}>
            New Email
          </span>
        </div>
        <button
          onClick={props.onDiscard}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', "font-size": 'calc(16px * var(--uadp-text-scale, 1))', padding: '0 4px' }}
        >
          &times;
        </button>
      </div>

      {/* Sent confirmation */}
      <Show when={sent()}>
        <div style={{
          padding: '32px 14px', "text-align": 'center',
          display: 'flex', "flex-direction": 'column', "align-items": 'center', gap: '8px',
        }}>
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="1.5">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
            <polyline points="22 4 12 14.01 9 11.01"/>
          </svg>
          <span style={{ "font-size": 'calc(13px * var(--uadp-text-scale, 1))', "font-weight": '600', color: '#10b981' }}>Email sent</span>
          <span style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>to {to()}</span>
        </div>
      </Show>

      {/* Form */}
      <Show when={!sent()}>
        <div style={{ padding: '12px 14px', display: 'flex', "flex-direction": 'column', gap: '8px' }}>
          {/* To */}
          <div>
            <label style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', "margin-bottom": '3px', display: 'block' }}>To</label>
            <input
              type="email"
              placeholder="recipient@email.com"
              value={to()}
              onInput={(e) => setTo(e.currentTarget.value)}
              style={inputStyle}
              onFocus={(e) => e.currentTarget.style.borderColor = accent()}
              onBlur={(e) => e.currentTarget.style.borderColor = 'var(--border-subtle)'}
            />
          </div>

          {/* Subject */}
          <div>
            <label style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', "margin-bottom": '3px', display: 'block' }}>Subject</label>
            <input
              type="text"
              placeholder="Email subject"
              value={subject()}
              onInput={(e) => setSubject(e.currentTarget.value)}
              style={inputStyle}
              onFocus={(e) => e.currentTarget.style.borderColor = accent()}
              onBlur={(e) => e.currentTarget.style.borderColor = 'var(--border-subtle)'}
            />
          </div>

          {/* Body */}
          <div>
            <label style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', "margin-bottom": '3px', display: 'block' }}>Message</label>
            <textarea
              placeholder="Write your message..."
              value={body()}
              onInput={(e) => setBody(e.currentTarget.value)}
              rows={5}
              style={{ ...inputStyle, resize: 'vertical', "min-height": '80px', "font-family": 'inherit' }}
              onFocus={(e) => e.currentTarget.style.borderColor = accent()}
              onBlur={(e) => e.currentTarget.style.borderColor = 'var(--border-subtle)'}
            />
          </div>

          {/* Actions */}
          <div style={{ display: 'flex', "justify-content": 'flex-end', gap: '8px', "margin-top": '4px' }}>
            <button
              onClick={props.onDiscard}
              style={{
                padding: '6px 14px', "border-radius": '6px',
                background: 'none', border: '1px solid var(--border-subtle)',
                color: 'var(--text-muted)', cursor: 'pointer', "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))',
              }}
            >
              Discard
            </button>
            <button
              onClick={handleSend}
              disabled={!canSend() || sending()}
              style={{
                padding: '6px 16px', "border-radius": '6px',
                background: canSend() && !sending() ? accent() : 'var(--border-subtle)',
                border: 'none', color: '#fff', cursor: canSend() ? 'pointer' : 'not-allowed',
                "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', "font-weight": '600',
                display: 'flex', "align-items": 'center', gap: '4px',
                opacity: sending() ? '0.7' : '1',
              }}
            >
              <Show when={sending()} fallback={
                <>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
                  </svg>
                  Send
                </>
              }>
                Sending...
              </Show>
            </button>
          </div>
        </div>
      </Show>
    </div>
  );
};
