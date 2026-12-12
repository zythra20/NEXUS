import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AnthropicProviderAdapter,
  GoogleProviderAdapter,
  OllamaProviderAdapter,
  OpenAIProviderAdapter,
} from "../dist/index.js";

describe("@nexus/providers Adapters (T-015)", () => {
  it("redacts outbound secrets before calling provider fetch and normalizes responses", async () => {
    let capturedBody = "";
    const mockFetch = async (_url, init) => {
      capturedBody = init?.body ?? "";
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: "ok-openai" } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
        text: async () => "",
      };
    };

    const openai = new OpenAIProviderAdapter({ apiKey: "test-key", fetchFn: mockFetch });
    const res = await openai.complete({
      model: "gpt-4o",
      messages: [{ role: "user", content: "Use token sk-ant-api03-secretvalue12345678" }],
    });

    assert.equal(res.provider, "openai");
    assert.equal(res.content, "ok-openai");
    assert.equal(capturedBody.includes("sk-ant-api03-secretvalue12345678"), false);
    assert.ok(capturedBody.includes("[REDACTED]"));
  });

  it("supports Anthropic, Google, and Ollama adapters", async () => {
    const anthropic = new AnthropicProviderAdapter({
      apiKey: "k",
      fetchFn: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ content: [{ text: "ok-anthropic" }] }),
        text: async () => "",
      }),
    });
    const r1 = await anthropic.complete({ model: "claude-sonnet", messages: [{ role: "user", content: "hi" }] });
    assert.equal(r1.content, "ok-anthropic");

    const google = new GoogleProviderAdapter({
      apiKey: "k",
      fetchFn: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: "ok-google" }] } }] }),
        text: async () => "",
      }),
    });
    const r2 = await google.complete({ model: "gemini-2.5-pro", messages: [{ role: "user", content: "hi" }] });
    assert.equal(r2.content, "ok-google");

    const ollama = new OllamaProviderAdapter({
      fetchFn: async (url) => ({
        ok: true,
        status: 200,
        json: async () => (url.endsWith("/api/tags") ? {} : { message: { content: "ok-ollama" } }),
        text: async () => "",
      }),
    });
    assert.equal(await ollama.healthCheck(), true);
    const r3 = await ollama.complete({ model: "llama3.1", messages: [{ role: "user", content: "hi" }] });
    assert.equal(r3.content, "ok-ollama");
  });
});
