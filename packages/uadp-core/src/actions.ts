import { z } from 'zod';
import { UadpObjectSchema } from './types';

// ---------------------------------------------------------------------------
// AgentResponseType — what kinds of responses the agent can produce
// ---------------------------------------------------------------------------

export const AgentResponseTypeSchema = z.enum([
  'text',
  'uadp_data',
  'action_request',
  'config_patch',
  'audio',
]);

export type AgentResponseType = z.infer<typeof AgentResponseTypeSchema>;

// ---------------------------------------------------------------------------
// AgentResponse — the structured response from the AI agent
// ---------------------------------------------------------------------------

export const AgentResponseSchema = z.object({
  type: AgentResponseTypeSchema,
  content: z.string().optional(),
  items: z.array(UadpObjectSchema).optional(),
  action: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});

export type AgentResponse = z.infer<typeof AgentResponseSchema>;
