import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  ComponentConfigDelta,
  ModelInfo,
  TokenEvent,
  ActionResultEvent,
  ComponentPatchEvent,
  AgentResponseEvent,
} from '../types';

// === Commands (invoke Rust) ===

/** Send text input to the agent */
export async function sendText(content: string, agentId: string = 'default'): Promise<void> {
  return invoke('agent_send_text', { content, agentId });
}

/** Send design delta to the agent */
export async function sendDesignDelta(
  componentType: string,
  delta: ComponentConfigDelta,
): Promise<void> {
  return invoke('agent_send_design_delta', { componentType, delta });
}

/** Get list of supported LLM models */
export async function getModels(): Promise<ModelInfo[]> {
  return invoke<ModelInfo[]>('agent_get_models');
}

/** Switch the LLM model for an agent */
export async function setModel(agentId: string, model: string): Promise<void> {
  return invoke('agent_set_model', { agentId, model });
}

// === Events (listen from Rust) ===

/** Listen for streaming tokens from the LLM */
export function onToken(callback: (event: TokenEvent) => void): Promise<UnlistenFn> {
  return listen<TokenEvent>('agent:token', (e) => callback(e.payload));
}

/** Listen for action results (UADP data fetched) */
export function onActionResult(
  callback: (event: ActionResultEvent) => void,
): Promise<UnlistenFn> {
  return listen<ActionResultEvent>('agent:action_result', (e) => callback(e.payload));
}

/** Listen for component config patches */
export function onComponentPatch(
  callback: (event: ComponentPatchEvent) => void,
): Promise<UnlistenFn> {
  return listen<ComponentPatchEvent>('agent:component_patch', (e) => callback(e.payload));
}

/** Listen for final agent response */
export function onResponse(
  callback: (event: AgentResponseEvent) => void,
): Promise<UnlistenFn> {
  return listen<AgentResponseEvent>('agent:response', (e) => callback(e.payload));
}

/** Listen for errors from the agent pipeline */
export function onError(callback: (error: string) => void): Promise<UnlistenFn> {
  return listen<string>('agent:error', (e) => callback(e.payload));
}
