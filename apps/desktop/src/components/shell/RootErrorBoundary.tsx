import { ErrorBoundary, type Component, type JSX } from 'solid-js';
import { t } from '../../i18n';

/**
 * Last-resort fallback for an error thrown while rendering or in an effect.
 * Deliberately plain: it must not depend on anything that may be what broke.
 */
const Fallback: Component<{ error: unknown }> = (props) => {
  console.error('[root] unhandled render error:', props.error);
  // `t` is read defensively: if the dictionary is what failed, show English.
  const text = (key: string, fallback: string): string => {
    try {
      return t(key);
    } catch {
      return fallback;
    }
  };
  return (
    <div
      role="alert"
      data-root-error
      style={{
        display: 'flex',
        'flex-direction': 'column',
        'align-items': 'center',
        'justify-content': 'center',
        gap: '12px',
        height: '100vh',
        padding: '24px',
        'text-align': 'center',
        color: 'var(--text-primary, #e5e7eb)',
        background: 'var(--surface-0, #0b0b0f)',
        'font-family': 'inherit',
      }}
    >
      <h1 style={{ margin: '0', 'font-size': '18px' }}>
        {text('root.error_title', 'Astral hit an unexpected error')}
      </h1>
      <p style={{ margin: '0', 'max-width': '420px', 'font-size': '14px', opacity: '0.75' }}>
        {text('root.error_body', 'Reloading usually fixes it. Your data is saved on this device.')}
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        style={{
          padding: '8px 16px',
          'border-radius': '8px',
          border: '1px solid var(--border-default, #3f3f46)',
          background: 'var(--surface-1, #18181b)',
          color: 'inherit',
          cursor: 'pointer',
          font: 'inherit',
        }}
      >
        {text('root.error_reload', 'Reload')}
      </button>
    </div>
  );
};

export const RootErrorBoundary: Component<{ children: JSX.Element }> = (props) => (
  <ErrorBoundary fallback={(error) => <Fallback error={error} />}>{props.children}</ErrorBoundary>
);
