import { type Component, For, onCleanup, onMount } from 'solid-js';
import MessageBubble from './MessageBubble';
import { chatStore } from '../../store/chat';

const MessageList: Component = () => {
  let containerRef: HTMLDivElement | undefined;
  let resizeObs: ResizeObserver | undefined;

  function attachAutoScroll() {
    if (!containerRef || typeof ResizeObserver === 'undefined') return;
    const el = containerRef;
    resizeObs?.disconnect();
    resizeObs = new ResizeObserver(() => {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (distanceFromBottom > 120) return;
      el.scrollTop = el.scrollHeight;
    });
    const inner = el.firstElementChild as Element | null;
    if (inner) resizeObs.observe(inner);
    resizeObs.observe(el);
  }

  onMount(() => { if (containerRef) containerRef.scrollTop = containerRef.scrollHeight; });
  onCleanup(() => resizeObs?.disconnect());

  return (
    <div
      ref={(el) => { containerRef = el; attachAutoScroll(); }}
      class="flex-1 overflow-y-auto px-4 py-4 space-y-3"
    >
      <For each={chatStore.messages}>
        {(message) => (
          <MessageBubble
            role={message.role}
            content={message.content}
            timestamp={message.timestamp}
          />
        )}
      </For>
    </div>
  );
};

export default MessageList;
