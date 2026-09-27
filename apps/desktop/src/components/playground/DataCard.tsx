import { type Component, Show, For, createMemo } from 'solid-js';
import type { DataItem } from '../../store/data';
import { formatDate, formatMoney, formatNumber } from '../../lib/format-locale';

interface Props { item: DataItem }

const DataCard: Component<Props> = (props) => {
  const d = () => props.item.data;
  const isFinancial = createMemo(() => d().amount !== undefined || d().balance !== undefined || d().price !== undefined);
  const isPost = createMemo(() => !!(d().body || (d().content && d().author)) && !isFinancial());
  const isMedia = createMemo(() => !!(d().thumbnail_url || d().thumbnail || d().cover_url || d().poster_url || d().video_url));
  const isEmail = createMemo(() => !!(d().subject && d().sender));

  return (
    <div
      class="rounded-[10px] overflow-hidden transition-all duration-150"
      style={{ background: 'var(--surface-1)', border: '1px solid var(--border-default)' }}
      onMouseEnter={(e) => e.currentTarget.style.borderColor = 'var(--accent-border)'}
      onMouseLeave={(e) => e.currentTarget.style.borderColor = 'var(--border-default)'}
    >
      {/* Header */}
      <div
        class="flex items-center justify-between px-3 py-2"
        style={{ background: 'var(--surface-1)', "border-bottom": '1px solid var(--border-subtle)' }}
      >
        <span class="text-[12px] font-medium capitalize" style={{ color: 'var(--text-secondary)' }}>
          {props.item.serviceId}
        </span>
        <span class="text-[10px] mono" style={{ color: 'var(--text-ghost)' }}>
          {relTime(props.item.receivedAt)}
        </span>
      </div>

      {/* Content */}
      <div class="px-3 py-2.5">
        <Show when={isFinancial()}><FinancialContent data={d()} /></Show>
        <Show when={isPost()}><PostContent data={d()} /></Show>
        <Show when={isMedia() && !isPost() && !isFinancial()}><MediaContent data={d()} /></Show>
        <Show when={isEmail()}><EmailContent data={d()} /></Show>
        <Show when={!isFinancial() && !isPost() && !isMedia() && !isEmail()}><GenericContent data={d()} /></Show>
      </div>
    </div>
  );
};

const FinancialContent: Component<{ data: Record<string, unknown> }> = (props) => {
  const amount = createMemo(() => {
    const d = props.data;
    if (typeof d.amount === 'object' && d.amount) return { value: Number((d.amount as any).value || 0), currency: String((d.amount as any).currency || 'MXN') };
    if (d.amount !== undefined) return { value: Number(d.amount), currency: 'MXN' };
    if (d.balance !== undefined) return { value: Number(d.balance), currency: 'MXN' };
    if (d.price !== undefined) return { value: Number(d.price), currency: 'MXN' };
    return { value: 0, currency: 'MXN' };
  });
  const isCredit = () => { const dir = props.data.direction; return dir === 'in' || dir === 'credit'; };
  const title = () => s(props.data.merchant) || s(props.data.merchant_name) || s(props.data.title) || s(props.data.label) || '';

  return (
    <div>
      <span class="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{title()}</span>
      <div class="mono text-[13px] font-medium mt-0.5" style={{ color: isCredit() ? 'var(--green)' : 'var(--accent-text)' }}>
        {formatMoney(amount().value, amount().currency)}
      </div>
    </div>
  );
};

const PostContent: Component<{ data: Record<string, unknown> }> = (props) => {
  const author = createMemo(() => {
    const a = props.data.author;
    if (typeof a === 'object' && a) return s((a as any).display_name) || s((a as any).handle) || '';
    return s(props.data.author as unknown) || '';
  });
  const body = () => s(props.data.body) || s(props.data.content) || '';

  return (
    <div>
      <div class="flex items-center gap-2 mb-1">
        <div class="w-[22px] h-[22px] rounded-full" style={{ background: 'var(--surface-2)' }} />
        <span class="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>{author()}</span>
      </div>
      <p class="text-[11px] leading-[1.55] line-clamp-3" style={{ color: 'var(--text-secondary)' }}>{body()}</p>
      <Show when={props.data.likes}>
        <div class="flex gap-3 mt-1.5 text-[10px]" style={{ color: 'var(--text-ghost)' }}>
          <span>♡ {formatNumber(Number(props.data.likes))}</span>
          <Show when={props.data.replies_count}><span>↩ {formatNumber(Number(props.data.replies_count))}</span></Show>
        </div>
      </Show>
    </div>
  );
};

const MediaContent: Component<{ data: Record<string, unknown> }> = (props) => {
  const img = () => s(props.data.thumbnail_url) || s(props.data.thumbnail) || s(props.data.cover_url) || s(props.data.poster_url) || '';
  const title = () => s(props.data.title) || s(props.data.name) || '';
  const sub = () => s(props.data.artist) || s(props.data.channel) || '';

  return (
    <div>
      <Show when={img()}><img src={img()} alt="" class="w-full h-28 object-cover rounded-lg mb-2" loading="lazy" /></Show>
      <p class="text-[11px] font-medium truncate" style={{ color: 'var(--text-secondary)' }}>{title()}</p>
      <Show when={sub()}><p class="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>{sub()}</p></Show>
    </div>
  );
};

const EmailContent: Component<{ data: Record<string, unknown> }> = (props) => (
  <div>
    <p class="text-[11px] font-medium mb-0.5" style={{ color: 'var(--text-secondary)' }}>{s(props.data.subject)}</p>
    <p class="text-[10px] mb-1" style={{ color: 'var(--accent-text)' }}>{s(props.data.sender)}</p>
    <Show when={s(props.data.preview)}><p class="text-[11px] line-clamp-2" style={{ color: 'var(--text-muted)' }}>{s(props.data.preview)}</p></Show>
  </div>
);

const GenericContent: Component<{ data: Record<string, unknown> }> = (props) => {
  const title = () => s(props.data.title) || s(props.data.name) || s(props.data.label) || '';
  const body = () => s(props.data.description) || s(props.data.body) || s(props.data.content) || '';

  return (
    <div>
      <Show when={title()}><p class="text-[11px] font-medium mb-0.5" style={{ color: 'var(--text-secondary)' }}>{title()}</p></Show>
      <Show when={body()}><p class="text-[11px] leading-[1.55] line-clamp-3" style={{ color: 'var(--text-muted)' }}>{body()}</p></Show>
    </div>
  );
};

function s(v: unknown): string { return typeof v === 'string' && v.length > 0 ? v : ''; }

function relTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60000) return 'ahora';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h`;
  return formatDate(new Date(ts), { month: 'short', day: 'numeric' });
}

export default DataCard;
