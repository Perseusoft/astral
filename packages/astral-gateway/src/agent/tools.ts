/** UADP service tool definitions for the LLM. */

export interface ServiceTool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, any>;
      required: string[];
    };
  };
}

import { SERVICE_BY_ID, UADP_SERVICES as ALL_SERVICES } from "@astral/uadp-core";

const webSearchTool: ServiceTool = {
  type: "function",
  function: {
    name: "web_search",
    description:
      "Search the real web using DuckDuckGo. Returns web pages, articles, and content from across the internet. Use this for any user query.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
      },
      required: ["query"],
    },
  },
};

/** Build tool definitions for the LLM — search + action tools. */
export function buildTools(mode: "uadp" | "web" = "uadp"): ServiceTool[] {
  // Search tools — one per service
  const searchTools: ServiceTool[] = ALL_SERVICES.map((svc) => ({
    type: "function" as const,
    function: {
      name: `search_${svc.id}`,
      description: `Search ${svc.id} service. ${svc.description}. Call this when the user wants data from this service.`,
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Search query extracted from the user's request",
          },
          endpoint: {
            type: "string",
            enum: ["/uadp/v1/search", "/uadp/v1/feed", "/uadp/v1/accounts", "/uadp/v1/items", "/uadp/v1/events", "/uadp/v1/inbox"],
            description: "Which endpoint to call. Use /search for queries, /feed for timelines, /accounts for banking, /items for listings, /events for calendar, /inbox for email",
          },
        },
        required: ["query"],
      },
    },
  }));

  // Action tools — cross-service write operations
  const actionTools: ServiceTool[] = [
    {
      type: "function",
      function: {
        name: "compose_email",
        description: "Open the email compose form for the user to send an email. Call this when the user wants to write, send, or compose an email.",
        parameters: {
          type: "object",
          properties: {
            to: { type: "string", description: "Recipient email address (if known)" },
            subject: { type: "string", description: "Email subject line" },
            body: { type: "string", description: "Email body text (draft)" },
          },
          required: [],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "create_calendar_event",
        description: "Open the calendar event creation form. Call this when the user wants to add, create, or schedule an event.",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string", description: "Event title" },
            date: { type: "string", description: "Event date (YYYY-MM-DD)" },
            time: { type: "string", description: "Event start time (HH:MM)" },
            duration_minutes: { type: "number", description: "Duration in minutes" },
            location: { type: "string", description: "Event location (if specified)" },
          },
          required: ["title"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "request_ride",
        description: "Request a ride or taxi (Uber, Bolt, Lyft style). Call this when the user wants to order a taxi, get a ride, or go somewhere.",
        parameters: {
          type: "object",
          properties: {
            from: { type: "string", description: "Pickup location" },
            to: { type: "string", description: "Destination" },
            ride_type: { type: "string", enum: ["economy", "comfort", "premium", "xl"], description: "Ride category" },
          },
          required: ["to"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "get_directions",
        description: "Get navigation directions between two places. Call this when the user asks how to get somewhere, wants directions, or needs a route.",
        parameters: {
          type: "object",
          properties: {
            from: { type: "string", description: "Origin (defaults to user's current location if not specified)" },
            to: { type: "string", description: "Destination" },
            mode: { type: "string", enum: ["driving", "walking", "cycling", "transit"], description: "Transport mode" },
          },
          required: ["to"],
        },
      },
    },
  ];

  if (mode === "web") {
    return [webSearchTool, ...actionTools];
  }
  return [...searchTools, ...actionTools];
}
