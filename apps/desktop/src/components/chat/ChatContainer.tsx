import { type Component, createSignal, createEffect, onMount, onCleanup } from 'solid-js';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { agentSendText } from '../../lib/commands';
import MessageList from './MessageList';
import ChatInput from './ChatInput';
import { chatStore } from '../../store/chat';
import { dataStore } from '../../store/data';
import { asContentLanguageReport } from '../../lib/content-language';

const ChatContainer: Component = () => {
  const [streaming, setStreaming] = createSignal(false);
  const [streamBuffer, setStreamBuffer] = createSignal('');
  const [streamMsgId, setStreamMsgId] = createSignal<string | null>(null);

  const unlisteners: UnlistenFn[] = [];

  onMount(async () => {
    // Listen for streaming tokens from the agent
    const unlisten1 = await listen<{ token: string; done: boolean }>('agent:token', (e) => {
      if (!e.payload.done) {
        setStreamBuffer((prev) => prev + e.payload.token);
        // Update the streaming message in-place
        const id = streamMsgId();
        if (id) {
          chatStore.updateMessage(id, streamBuffer() + e.payload.token);
        }
      } else {
        // Streaming done — finalize
        setStreaming(false);
      }
    });
    unlisteners.push(unlisten1);

    // Listen for final response
    const unlisten2 = await listen<{ text: string; modality: string }>('agent:response', (e) => {
      const id = streamMsgId();
      if (id && e.payload.text) {
        chatStore.updateMessage(id, e.payload.text);
      } else if (e.payload.text) {
        chatStore.addMessage('assistant', e.payload.text);
      }
      setStreaming(false);
      setStreamBuffer('');
      setStreamMsgId(null);
    });
    unlisteners.push(unlisten2);

    // Listen for action results (UADP data) — send to playground
    const unlisten3 = await listen<{ results: any[] }>('agent:action_result', (e) => {
      if (e.payload.results && e.payload.results.length > 0) {
        for (const result of e.payload.results) {
          if (result.success && result.data) {
            const serviceId = result.action?.service_id || result.action?.serviceId || 'unknown';
            dataStore.addRawData(
              serviceId,
              result.data,
              undefined,
              undefined,
              asContentLanguageReport(result.language),
              result.publisher,
              // §18 — see the note at the same call in ChatPanel.
              { navigation: result.navigation, i18n: result.i18n, contentLanguages: result.content_languages },
            );
          }
        }
        chatStore.addMessage('assistant', `Data loaded — check the playground panel.`);
      }
    });
    unlisteners.push(unlisten3);

    // Listen for errors
    const unlisten4 = await listen<string>('agent:error', (e) => {
      chatStore.addMessage('assistant', `Error: ${e.payload}`);
      setStreaming(false);
      setStreamBuffer('');
      setStreamMsgId(null);
    });
    unlisteners.push(unlisten4);
  });

  onCleanup(() => {
    unlisteners.forEach((fn) => fn());
  });

  async function handleSend(content: string) {
    chatStore.addMessage('user', content);

    // Create a placeholder assistant message for streaming
    const placeholderId = chatStore.addMessage('assistant', '...');
    setStreamMsgId(placeholderId);
    setStreamBuffer('');
    setStreaming(true);

    try {
      await agentSendText(content);
    } catch (e) {
      const errMsg = String(e);
      chatStore.updateMessage(placeholderId, `Error: ${errMsg}`);
      setStreaming(false);
      setStreamMsgId(null);
    }
  }

  return (
    <div class="flex flex-col h-full">
      <MessageList />
      <ChatInput onSend={handleSend} disabled={streaming()} />
    </div>
  );
};

export default ChatContainer;
