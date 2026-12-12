const SECRET_PATTERNS = [
  // OpenAI / Anthropic / Stripe / Generic sk- keys
  /\bsk-(?:ant-api\d+-|proj-)?[A-Za-z0-9_-]{16,}\b/g,
  // GitHub PATs
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  // AWS Access Key IDs
  /\bAKIA[0-9A-Z]{16}\b/g,
  // Google API keys
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  // Bearer tokens in headers/strings
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi,
  // PEM private key blocks
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  // Key-value secret assignments (e.g. API_KEY=..., token: "...")
  /\b([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|PRIVATE_KEY)[A-Z0-9_]*)\s*[:=]\s*["']?([A-Za-z0-9/+=._-]{12,})["']?/gi,
];

function shannonEntropy(str: string): number {
  const counts = new Map<string, number>();
  for (const ch of str) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / str.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function isLikelySecretToken(token: string): boolean {
  if (token.length < 24) return false;
  // Ignore file paths or UUIDs with hyphens only
  if (token.includes("/") && !token.includes("=")) return false;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) return false;
  const hasUpper = /[A-Z]/.test(token);
  const hasLower = /[a-z]/.test(token);
  const hasDigit = /[0-9]/.test(token);
  return hasUpper && hasLower && hasDigit && shannonEntropy(token) >= 4.0;
}

export class SecretRedactor {
  static redactString(input: string): string {
    let result = input;
    for (const pattern of SECRET_PATTERNS) {
      result = result.replace(pattern, (match, keyName, secretVal) => {
        if (keyName && secretVal) {
          return `${keyName}=[REDACTED]`;
        }
        return "[REDACTED]";
      });
    }
    // High-entropy standalone token sweep
    result = result.replace(/\b[A-Za-z0-9+/_=-]{24,}\b/g, (token) =>
      isLikelySecretToken(token) ? "[REDACTED]" : token,
    );
    return result;
  }

  static redactValue<T>(value: T): T {
    if (typeof value === "string") {
      return SecretRedactor.redactString(value) as unknown as T;
    }
    if (Array.isArray(value)) {
      return value.map((item) => SecretRedactor.redactValue(item)) as unknown as T;
    }
    if (value !== null && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (/^(password|secret|token|api_key|apikey|private_key)$/i.test(k)) {
          out[k] = "[REDACTED]";
        } else {
          out[k] = SecretRedactor.redactValue(v);
        }
      }
      return out as T;
    }
    return value;
  }
}
