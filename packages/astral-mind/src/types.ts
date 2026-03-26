export type Modality = 'text' | 'voice' | 'design';

export interface UnifiedInput {
  modality: Modality;
  content: string;
  layerMeta?: LayerMeta;
}

export type LayerMeta =
  | { type: 'voice'; durationMs: number; confidence: number; language: string }
  | { type: 'design'; componentType: string; delta: ComponentConfigDelta };

export interface ComponentConfigDelta {
  fieldChanges: FieldChange[];
  layoutChange?: string;
  themeChange?: Record<string, unknown>;
}

export interface FieldChange {
  field: string;
  visible?: boolean;
  position?: string;
  style?: string;
}

export interface IntentPlan {
  intent: Intent;
  entities: Entity[];
  actions: AgentAction[];
  responseText: string;
  responseModality: Modality;
  componentPatch?: ComponentConfigPatch;
}

export type Intent =
  | { type: 'fetch_data'; service: string; pageType: string; params: Record<string, unknown> }
  | { type: 'write_data'; service: string; action: string; payload: Record<string, unknown> }
  | { type: 'configure_component'; componentType: string; patch: ComponentConfigPatch }
  | { type: 'navigate'; destination: string }
  | { type: 'conversation' };

export interface Entity {
  name: string;
  entityType: string;
  value: unknown;
}

export interface AgentAction {
  actionType: 'uadp_call' | 'text_response' | 'config_update' | 'audio_response';
  serviceId?: string;
  actionName: string;
  params: Record<string, unknown>;
}

export interface ComponentConfigPatch {
  uadpType: string;
  changes: Record<string, unknown>;
}

export interface ActionResult {
  action: AgentAction;
  success: boolean;
  data?: unknown;
  error?: string;
}

export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  requiresApiKey: boolean;
  isLocal: boolean;
  contextWindow: number;
}

// Tauri event payloads
export interface TokenEvent {
  token: string;
  done: boolean;
}

export interface ActionResultEvent {
  results: ActionResult[];
  components: unknown[];
}

export interface ComponentPatchEvent {
  uadpType: string;
  patch: ComponentConfigPatch;
}

export interface AgentResponseEvent {
  text: string;
  modality: Modality;
}
