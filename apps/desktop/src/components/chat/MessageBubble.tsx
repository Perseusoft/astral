import type { Component } from 'solid-js';

interface MessageBubbleProps {
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
}

const MessageBubble: Component<MessageBubbleProps> = (props) => {
  const formattedTime = () => {
    const date = new Date(props.timestamp);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const isUser = () => props.role === 'user';

  return (
    <div
      class={`flex ${isUser() ? 'justify-end' : 'justify-start'}`}
    >
      <div
        class={`max-w-[75%] rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
          isUser()
            ? 'bg-accent text-white rounded-br-sm'
            : 'bg-elevated text-primary rounded-bl-sm'
        }`}
      >
        <p class="whitespace-pre-wrap break-words">{props.content}</p>
        <span
          class={`block mt-1 text-[0.65rem] ${
            isUser() ? 'text-white/60' : 'text-muted'
          }`}
        >
          {formattedTime()}
        </span>
      </div>
    </div>
  );
};

export default MessageBubble;
