import { invoke } from '@tauri-apps/api/core';

/**
 * Ping the Tauri backend. Returns a greeting string.
 */
export const ping = (value: string): Promise<string> =>
  invoke('ping', { value });

export const agentSendText = (content: string, mode: string = 'uadp', agentId: string = 'default'): Promise<void> =>
  invoke('agent_send_text', { content, mode, agentId });

export const agentSetModel = (model: string): Promise<void> =>
  invoke('agent_set_model', { model });

export const uadpRegisterDomain = (domain: string): Promise<void> =>
  invoke('uadp_register_domain', { domain });

export const uadpListServices = (): Promise<unknown[]> =>
  invoke('uadp_list_services');
