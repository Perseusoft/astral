import { type Component, Show, For, createSignal, JSX } from 'solid-js';
import { Button } from '@astral/astral-ui';
import { welcomeStore } from '../../store/welcome';
import { tourStore } from '../../store/tour';
import { clearIntroFailure, introFailed, introduceAstral } from '../../store/first-run';
import { t } from '../../i18n';

// ---------------------------------------------------------------------------
// SVG Icons — Lucide-style stroke icons (24x24 viewBox, stroke-width 1.5)
// ---------------------------------------------------------------------------

const Icon = (props: { children: JSX.Element; color?: string }) => (
  <div style={{
    width: '32px', height: '32px', "flex-shrink": '0',
    "border-radius": '8px',
    background: `${props.color ?? 'var(--accent)'}10`,
    display: 'flex', "align-items": 'center', "justify-content": 'center',
  }}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={props.color ?? 'var(--accent)'} stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      {props.children}
    </svg>
  </div>
);

const IconDiscover = () => (
  <Icon color="#FF7A3D">
    <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
  </Icon>
);

const IconFinance = () => (
  <Icon color="#10b981">
    <rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>
  </Icon>
);

const IconShopping = () => (
  <Icon color="#f59e0b">
    <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>
  </Icon>
);

const IconNews = () => (
  <Icon color="#8b5cf6">
    <path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/><path d="M18 14h-8"/><path d="M15 18h-5"/><path d="M10 6h8v4h-8V6Z"/>
  </Icon>
);

const IconMusic = () => (
  <Icon color="#ec4899">
    <path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>
  </Icon>
);

const IconShield = () => (
  <Icon color="#00C9DB">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>
  </Icon>
);

// Intro section icons (smaller, inline)
const MiniIcon = (props: { children: JSX.Element; color: string }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={props.color} stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style={{ "flex-shrink": '0', "margin-top": '1px' }}>
    {props.children}
  </svg>
);

// ---------------------------------------------------------------------------
// Feature list
// ---------------------------------------------------------------------------

/** All three text fields hold i18n keys, not literals. */
interface Feature {
  icon: () => JSX.Element;
  title: string;
  desc: string;
  example: string;
}

const features: Feature[] = [
  {
    icon: IconDiscover,
    title: 'welcome.feature.discover.title',
    desc: 'welcome.feature.discover.desc',
    example: 'welcome.feature.discover.example',
  },
  {
    icon: IconFinance,
    title: 'welcome.feature.finance.title',
    desc: 'welcome.feature.finance.desc',
    example: 'welcome.feature.finance.example',
  },
  {
    icon: IconShopping,
    title: 'welcome.feature.shopping.title',
    desc: 'welcome.feature.shopping.desc',
    example: 'welcome.feature.shopping.example',
  },
  {
    icon: IconNews,
    title: 'welcome.feature.news.title',
    desc: 'welcome.feature.news.desc',
    example: 'welcome.feature.news.example',
  },
  {
    icon: IconMusic,
    title: 'welcome.feature.music.title',
    desc: 'welcome.feature.music.desc',
    example: 'welcome.feature.music.example',
  },
  {
    icon: IconShield,
    title: 'welcome.feature.privacy.title',
    desc: 'welcome.feature.privacy.desc',
    example: '',
  },
];

// ---------------------------------------------------------------------------
// WelcomeDialog component
// ---------------------------------------------------------------------------

const WelcomeDialog: Component = () => {
  const [step, setStep] = createSignal(0);

  return (
    <Show when={welcomeStore.open}>
      {/* Backdrop */}
      <div
        onClick={() => welcomeStore.dismiss()}
        style={{
          position: 'fixed', inset: '0',
          background: 'rgba(0,0,0,0.6)',
          "backdrop-filter": 'blur(8px)',
          "z-index": '10000',
          animation: 'fadeIn 0.2s ease',
        }}
      />

      {/* Dialog */}
      <div
        class="animate-dialog-in"
        style={{
          position: 'fixed',
          top: '50%', left: '50%',
          transform: 'translate(-50%, -50%)',
          width: 'min(520px, 90vw)',
          "max-height": '85vh',
          "border-radius": '16px',
          background: 'var(--bg)',
          border: '1px solid var(--border-subtle)',
          "box-shadow": '0 24px 80px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,122,61,0.1)',
          "z-index": '10001',
          overflow: 'hidden',
          display: 'flex', "flex-direction": 'column',
        }}
      >
        {/* Header */}
        <div style={{
          padding: '28px 28px 20px',
          background: 'linear-gradient(135deg, rgba(255,122,61,0.08) 0%, rgba(0,201,219,0.05) 100%)',
          "border-bottom": '1px solid var(--border-subtle)',
          "text-align": 'center',
        }}>
          <div style={{
            width: '48px', height: '48px', margin: '0 auto 12px',
            "border-radius": '14px',
            background: 'var(--accent-bg)',
            display: 'flex', "align-items": 'center', "justify-content": 'center',
            "box-shadow": '0 4px 16px rgba(255,122,61,0.2)',
          }}>
            <svg viewBox="0 0 64 64" width="28" height="28">
              <defs>
                <linearGradient id="w-grad" x1="0.5" y1="1" x2="0.5" y2="0">
                  <stop offset="0" stop-color="#FFB84D"/>
                  <stop offset="0.5" stop-color="#FF7A3D"/>
                  <stop offset="1" stop-color="#00C9DB"/>
                </linearGradient>
              </defs>
              <path d="M 32 6 L 58 58 L 46 58 L 32 23 L 18 58 L 6 58 Z" fill="url(#w-grad)"/>
              <ellipse cx="32" cy="45" rx="4" ry="4" fill="#FFB84D"/>
            </svg>
          </div>

          <h1 style={{ "font-size": 'var(--font-display)', "font-weight": 'var(--font-weight-bold)', color: 'var(--text-primary)', margin: '0 0 4px' }}>
            {t('welcome.title')}
          </h1>
          <p style={{ "font-size": 'var(--font-small)', color: 'var(--text-secondary)', margin: '0', "line-height": '1.5' }}>
            {t('welcome.subtitle')}
          </p>
        </div>

        {/* Content */}
        <div style={{ padding: '20px 28px', overflow: 'auto', flex: '1' }}>
          {/* Step dots */}
          <div style={{ display: 'flex', "justify-content": 'center', gap: '6px', "margin-bottom": '20px' }}>
            {[0, 1, 2].map((i) => (
              <div
                onClick={() => setStep(i)}
                title={t('welcome.step_dot', { n: String(i + 1) })}
                style={{
                  width: step() === i ? '20px' : '6px', height: '6px',
                  "border-radius": '3px', cursor: 'pointer',
                  background: step() === i ? 'var(--accent)' : 'var(--border-subtle)',
                  transition: 'all 0.3s ease',
                }}
              />
            ))}
          </div>

          {/* Step 0: Intro */}
          <Show when={step() === 0}>
            <div style={{ "text-align": 'center' }}>
              {/* The first run tries to render Astral's own site, through UADP,
                  as the first thing on the canvas. When that could not be
                  fetched the canvas behind this dialog is empty, and the only
                  acceptable thing to do about it is say so — an empty canvas
                  with no explanation reads as a broken app. */}
              <Show when={introFailed()}>
                <div
                  role="status"
                  style={{
                    display: 'flex', "align-items": 'flex-start', gap: '8px',
                    padding: '10px 12px', "margin-bottom": '14px',
                    "border-radius": '10px', "text-align": 'left',
                    background: 'var(--surface-1)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <span style={{ "font-size": 'var(--font-caption)', color: 'var(--text-secondary)', "line-height": '1.5', flex: '1' }}>
                    {t('welcome.offline_notice')}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    title={t('welcome.offline_retry_tip')}
                    onClick={() => { clearIntroFailure(); void introduceAstral(); }}
                  >
                    {t('welcome.offline_retry')}
                  </Button>
                </div>
              </Show>
              <p style={{ "font-size": 'var(--font-body)', color: 'var(--text-secondary)', "line-height": '1.7', margin: '0 0 16px' }}>
                {t('welcome.intro')}
              </p>

              <div style={{
                display: 'grid', "grid-template-columns": 'repeat(2, 1fr)', gap: '10px',
                "text-align": 'left',
              }}>
                {/* UADP */}
                <div style={{ padding: '12px', "border-radius": '10px', background: 'rgba(255,122,61,0.05)', border: '1px solid rgba(255,122,61,0.1)' }}>
                  <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-bottom": '4px' }}>
                    <MiniIcon color="#FF7A3D">
                      <path d="M12 2 L22 22 H2 Z"/><circle cx="12" cy="16" r="1.5"/>
                    </MiniIcon>
                    <span style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--accent)' }}>{t('welcome.card.uadp')}</span>
                  </div>
                  <p style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)', margin: '0', "line-height": '1.4' }}>
                    {t('welcome.uadp_desc')}
                  </p>
                </div>

                {/* AI Agent */}
                <div style={{ padding: '12px', "border-radius": '10px', background: 'rgba(0,201,219,0.05)', border: '1px solid rgba(0,201,219,0.1)' }}>
                  <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-bottom": '4px' }}>
                    <MiniIcon color="#00C9DB">
                      <path d="M12 8V4H8"/><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>
                    </MiniIcon>
                    <span style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)', color: '#00C9DB' }}>{t('welcome.card.agent')}</span>
                  </div>
                  <p style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)', margin: '0', "line-height": '1.4' }}>
                    {t('welcome.agent_desc')}
                  </p>
                </div>

                {/* Passkeys */}
                <div style={{ padding: '12px', "border-radius": '10px', background: 'rgba(139,92,246,0.05)', border: '1px solid rgba(139,92,246,0.1)' }}>
                  <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-bottom": '4px' }}>
                    <MiniIcon color="#8b5cf6">
                      <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"/>
                    </MiniIcon>
                    <span style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)', color: '#8b5cf6' }}>{t('welcome.card.passkeys')}</span>
                  </div>
                  <p style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)', margin: '0', "line-height": '1.4' }}>
                    {t('welcome.passkey_desc')}
                  </p>
                </div>

                {/* Your Data */}
                <div style={{ padding: '12px', "border-radius": '10px', background: 'rgba(16,185,129,0.05)', border: '1px solid rgba(16,185,129,0.1)' }}>
                  <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-bottom": '4px' }}>
                    <MiniIcon color="#10b981">
                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
                    </MiniIcon>
                    <span style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)', color: '#10b981' }}>{t('welcome.card.data')}</span>
                  </div>
                  <p style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)', margin: '0', "line-height": '1.4' }}>
                    {t('welcome.data_desc')}
                  </p>
                </div>
              </div>
            </div>
          </Show>

          {/* Step 1: Features */}
          <Show when={step() === 1}>
            <div style={{ display: 'flex', "flex-direction": 'column', gap: '8px' }}>
              <For each={features}>
                {(feat) => (
                  <div style={{
                    display: 'flex', gap: '12px', padding: '10px 12px',
                    "border-radius": '10px', border: '1px solid var(--border-subtle)',
                    transition: 'background 150ms ease', "align-items": 'flex-start',
                  }}
                  onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,122,61,0.03)'}
                  onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                  >
                    {feat.icon()}
                    <div style={{ "min-width": '0' }}>
                      <span style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>
                        {t(feat.title)}
                      </span>
                      <p style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)', margin: '2px 0 0', "line-height": '1.4' }}>
                        {t(feat.desc)}
                      </p>
                      <Show when={feat.example}>
                        <code style={{
                          "font-size": '10px', color: 'var(--accent)',
                          background: 'rgba(255,122,61,0.06)',
                          padding: '2px 6px', "border-radius": '4px',
                          display: 'inline-block', "margin-top": '4px',
                        }}>
                          {t(feat.example)}
                        </code>
                      </Show>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </Show>

          {/* Step 2: Try it */}
          <Show when={step() === 2}>
            <div style={{ "text-align": 'center' }}>
              <p style={{ "font-size": 'var(--font-body)', color: 'var(--text-secondary)', "line-height": '1.7', margin: '0 0 20px' }}>
                {t('welcome.try_intro')}
              </p>

              <div style={{ display: 'flex', "flex-direction": 'column', gap: '8px', "text-align": 'left' }}>
                {[
                  'welcome.try.1',
                  'welcome.try.2',
                  'welcome.try.3',
                  'welcome.try.4',
                ].map((key) => (
                  <button
                    onClick={() => {
                      const text = t(key);
                      window.dispatchEvent(new CustomEvent('astral:submit-query', { detail: { text } }));
                      welcomeStore.dismiss();
                    }}
                    title={t('welcome.try_tooltip')}
                    style={{
                      padding: '10px 14px', "border-radius": '10px',
                      background: 'rgba(255,122,61,0.04)',
                      border: '1px solid rgba(255,122,61,0.12)',
                      color: 'var(--text-primary)',
                      cursor: 'pointer', "text-align": 'left',
                      "font-size": 'var(--font-small)', "line-height": '1.4',
                      display: 'flex', "align-items": 'center', gap: '10px',
                      transition: 'all 150ms ease',
                    }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,122,61,0.08)'; e.currentTarget.style.borderColor = 'rgba(255,122,61,0.25)'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(255,122,61,0.04)'; e.currentTarget.style.borderColor = 'rgba(255,122,61,0.12)'; }}
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style={{ "flex-shrink": '0' }}>
                      <path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>
                    </svg>
                    {t(key)}
                  </button>
                ))}
              </div>
            </div>
          </Show>
        </div>

        {/* Footer */}
        <div class="astral-welcome-footer" style={{
          padding: '16px 28px',
          "border-top": '1px solid var(--border-subtle)',
          display: 'flex', "justify-content": 'space-between', "align-items": 'center',
          gap: '8px', "flex-wrap": 'wrap',
        }}>
          <div style={{ display: 'flex', "align-items": 'center', gap: '4px', "flex-wrap": 'wrap' }}>
            <Button
              variant="ghost"
              size="md"
              onClick={() => welcomeStore.dismiss()}
            >
              {t('welcome.skip')}
            </Button>
            {/* Where the tour lives for good: this dialog, which the topbar's
                Help button opens. The tour is offered by itself exactly once, so
                this is the only way back into it — and the reason it is on every
                step rather than only the last one. */}
            <Button
              variant="secondary"
              size="md"
              title={t('welcome.tour_tip')}
              onClick={() => {
                welcomeStore.dismiss();
                tourStore.start();
              }}
            >
              {t('welcome.tour')}
            </Button>
          </div>

          <label style={{
            display: 'flex', "align-items": 'center', gap: '6px', cursor: 'pointer',
            "font-size": 'var(--font-caption)', color: 'var(--text-muted)',
          }}>
            <input
              type="checkbox"
              checked={welcomeStore.hideAtStartup}
              onChange={(e) => welcomeStore.setHideAtStartup(e.currentTarget.checked)}
            />
            {t('welcome.hide_at_startup')}
          </label>

          <div style={{ display: 'flex', gap: '8px' }}>
            <Show when={step() > 0}>
              <Button
                variant="secondary"
                size="md"
                onClick={() => setStep(step() - 1)}
              >
                {t('welcome.back')}
              </Button>
            </Show>
            <Button
              variant="primary"
              size="md"
              onClick={() => step() < 2 ? setStep(step() + 1) : welcomeStore.dismiss()}
            >
              {step() < 2 ? t('welcome.next') : t('welcome.start')}
            </Button>
          </div>
        </div>
      </div>
    </Show>
  );
};

export default WelcomeDialog;
