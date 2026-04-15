import { type Component, For, createEffect, onMount } from 'solid-js';
import MessageBubble from './MessageBubble';
import { chatStore } from '../../store/chat';

const MessageList: Component = () => {
  let containerRef: HTMLDivElement | undefined;

  function scrollToBottom() {
    if (containerRef) {
      containerRef.scrollTop = containerRef.scrollHeight;
    }
  }

  onMount(() => {
    scrollToBottom();
  });

  createEffect(() => {
    const msgs = chatStore.messages;
    const _len = msgs.length;
    const _last = msgs[msgs.length - 1]?.content;
    queueMicrotask(scrollToBottom);
  });

  return (
    <div
      ref={containerRef}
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
