// ─── Astral Sentinel Types ───────────────────────────────────────────────────

export interface VoiceConfig {
  tts_model: string;
  tts_voice: string;
  stt_model: string;
  stt_language: string;
  speaking_speed: number;
  wake_word_enabled: boolean;
}

export interface ConnectorEntry {
  service_id: string;
  service_name: string;
  uadp_endpoint: string;
  encrypted_token: string;
  token_iv: string;
  scopes: string[];
  connected_at: number;
  expires_at: number | null;
}

export interface MemoryEntry {
  id: string;
  content: string;
  role: "system" | "user" | "assistant";
  created_at: number;
}

export interface AgentInstance {
  id: string;
  name: string;
  system_prompt: string;
  model: string;
  memory: MemoryEntry[];
  tools_enabled: string[];
  created_at: number;
  last_active: number;
}

export interface ShortcutEntry {
  trigger: string;
  action: string;
  description: string;
  icon: string;
}

export interface HistoryEntry {
  id: string;
  user_id: string;
  agent_id: string | null;
  role: string;
  content: string;
  metadata: Record<string, unknown> | null;
  created_at: number;
}

export interface ComponentConfig {
  uadp_type: string;
  config: Record<string, unknown>;
  updated_at: number;
}

export interface AstralProfile {
  base: {
    user_id: string;
    display_name: string;
    locale: string;
    avatar_seed: string;
    created_at: number;
    updated_at: number;
  };
  ext: {
    "astral.voice": VoiceConfig;
    "astral.connectors": ConnectorEntry[];
    "astral.components": ComponentConfig[];
    "astral.agents": AgentInstance[];
    "astral.shortcuts": ShortcutEntry[];
    "astral.input_layer": "text" | "voice" | "design";
  };
  ai_hints: {
    persona: string;
    key_concepts: string[];
    user_goals: string[];
  };
}

export interface JwtPayload {
  user_id: string;
  scopes: string[];
  device_id: string;
  iat: number;
  exp: number;
}
