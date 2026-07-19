import { createSignal } from 'solid-js';

/** Whether the notifications slide-over panel is open. */
export const [notifOpen, setNotifOpen] = createSignal(false);
