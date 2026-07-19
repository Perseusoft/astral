import { createSignal } from 'solid-js';

/** Whether the workspace sidebar (notes/todos/clipboard) is open. */
export const [workspaceOpen, setWorkspaceOpen] = createSignal(false);
