import { NexusError, SecretRedactor } from "@nexus/core";

export interface ProviderMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ProviderRequest {
  model: string;
  messages: ProviderMessage[];
  temperature?: number;
  max_tokens?: number;
}

export interface ProviderResponse {
  provider: string;
  model: string;
  content: string;
  usage?: { input_tokens?: number; output_tokens?: number };
}

export interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface FetchResponse {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
}

export type FetchLike = (url: string, init?: FetchInit) => Promise<FetchResponse>;

interface OpenAIJson { choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number }; }
interface AnthropicJson { content?: Array<{ text?: string }>; usage?: { input_tokens?: number; output_tokens?: number }; }
interface GoogleJson { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>; }
interface OllamaJson { message?: { content?: string }; }

export interface IProviderAdapter {
  readonly id: string;
  readonly kind: "local" | "cloud";
  complete(req: ProviderRequest): Promise<ProviderResponse>;
  healthCheck(): Promise<boolean>;
}

export function sanitizeOutboundRequest(req: ProviderRequest): ProviderRequest {
  return {
    ...req,
    messages: req.messages.map((m) => ({
      role: m.role,
      content: SecretRedactor.redactString(m.content),
    })),
  };
}

export class OpenAIProviderAdapter implements IProviderAdapter {
  readonly id = "openai";
  readonly kind = "cloud";
  private readonly apiKey;
  private readonly baseUrl;
  private readonly fetchFn;

  constructor(options: { apiKey?: string; baseUrl?: string; fetchFn?: FetchLike }) {
    this.apiKey = options.apiKey ?? process.env.OPENAI_API_KEY ?? "";
    this.baseUrl = options.baseUrl ?? "https://api.openai.com/v1";
    this.fetchFn = options.fetchFn ?? (globalThis.fetch as unknown as FetchLike);
  }

  async complete(req: ProviderRequest): Promise<ProviderResponse> {
    const safe = sanitizeOutboundRequest(req);
    const res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(safe),
    });
    if (!res.ok) {
      throw new NexusError("NEXUS_ERR_PROVIDER_RATE_LIMIT", `OpenAI HTTP ${res.status}`, {
        retryable: res.status === 429 || res.status >= 500,
      });
    }
    const data = (await res.json()) as OpenAIJson;
    return {
      provider: this.id,
      model: req.model,
      content: data.choices?.[0]?.message?.content ?? "",
      usage: {
        input_tokens: data.usage?.prompt_tokens,
        output_tokens: data.usage?.completion_tokens,
      },
    };
  }

  async healthCheck(): Promise<boolean> {
    return Boolean(this.apiKey);
  }
}

export class AnthropicProviderAdapter implements IProviderAdapter {
  readonly id = "anthropic";
  readonly kind = "cloud";
  private readonly apiKey;
  private readonly baseUrl;
  private readonly fetchFn;

  constructor(options: { apiKey?: string; baseUrl?: string; fetchFn?: FetchLike }) {
    this.apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY ?? "";
    this.baseUrl = options.baseUrl ?? "https://api.anthropic.com/v1";
    this.fetchFn = options.fetchFn ?? (globalThis.fetch as unknown as FetchLike);
  }

  async complete(req: ProviderRequest): Promise<ProviderResponse> {
    const safe = sanitizeOutboundRequest(req);
    const systemMsg = safe.messages.find((m) => m.role === "system")?.content;
    const chatMsgs = safe.messages.filter((m) => m.role !== "system");

    const res = await this.fetchFn(`${this.baseUrl}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: safe.model,
        max_tokens: safe.max_tokens ?? 2048,
        system: systemMsg,
        messages: chatMsgs,
      }),
    });
    if (!res.ok) {
      throw new NexusError("NEXUS_ERR_PROVIDER_RATE_LIMIT", `Anthropic HTTP ${res.status}`, {
        retryable: res.status === 429 || res.status >= 500,
      });
    }
    const data = (await res.json()) as AnthropicJson;
    return {
      provider: this.id,
      model: req.model,
      content: data.content?.[0]?.text ?? "",
      usage: data.usage,
    };
  }

  async healthCheck(): Promise<boolean> {
    return Boolean(this.apiKey);
  }
}

export class GoogleProviderAdapter implements IProviderAdapter {
  readonly id = "google";
  readonly kind = "cloud";
  private readonly apiKey;
  private readonly baseUrl;
  private readonly fetchFn;

  constructor(options: { apiKey?: string; baseUrl?: string; fetchFn?: FetchLike }) {
    this.apiKey = options.apiKey ?? process.env.GEMINI_API_KEY ?? "";
    this.baseUrl = options.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta";
    this.fetchFn = options.fetchFn ?? (globalThis.fetch as unknown as FetchLike);
  }

  async complete(req: ProviderRequest): Promise<ProviderResponse> {
    const safe = sanitizeOutboundRequest(req);
    const res = await this.fetchFn(
      `${this.baseUrl}/models/${encodeURIComponent(safe.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: safe.messages.map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          })),
        }),
      },
    );
    if (!res.ok) {
      throw new NexusError("NEXUS_ERR_PROVIDER_RATE_LIMIT", `Google Gemini HTTP ${res.status}`, {
        retryable: res.status === 429 || res.status >= 500,
      });
    }
    const data = (await res.json()) as GoogleJson;
    return {
      provider: this.id,
      model: req.model,
      content: data.candidates?.[0]?.content?.parts?.[0]?.text ?? "",
    };
  }

  async healthCheck(): Promise<boolean> {
    return Boolean(this.apiKey);
  }
}

export class OllamaProviderAdapter implements IProviderAdapter {
  readonly id = "ollama";
  readonly kind = "local";
  private readonly baseUrl;
  private readonly fetchFn;

  constructor(options?: { baseUrl?: string; fetchFn?: FetchLike }) {
    this.baseUrl = options?.baseUrl ?? "http://127.0.0.1:11434";
    this.fetchFn = options?.fetchFn ?? (globalThis.fetch as unknown as FetchLike);
  }

  async complete(req: ProviderRequest): Promise<ProviderResponse> {
    const safe = sanitizeOutboundRequest(req);
    const res = await this.fetchFn(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: safe.model, messages: safe.messages, stream: false }),
    });
    if (!res.ok) {
      throw new NexusError("NEXUS_ERR_PROVIDER_RATE_LIMIT", `Ollama HTTP ${res.status}`, {
        retryable: true,
      });
    }
    const data = (await res.json()) as OllamaJson;
    return {
      provider: this.id,
      model: req.model,
      content: data.message?.content ?? "",
    };
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/tags`, { method: "GET" });
      return res.ok;
    } catch {
      return false;
    }
  }
}
