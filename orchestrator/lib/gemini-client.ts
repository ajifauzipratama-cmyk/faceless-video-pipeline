export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

const GEMINI_TIMEOUT_MS = 35_000;
const GEMINI_MAX_ATTEMPTS = 5;
const GEMINI_BACKOFF_SECS = [5, 10, 20, 40] as const;
const GEMINI_JITTER_MAX_SECS = 2;
const GEMINI_RETRY_AFTER_MAX_SECS = 60;
const GEMINI_RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const GEMINI_FALLBACK_STATUSES = new Set([429, 503]);

export class GeminiApiError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null) {
    super(message);
    this.name = "GeminiApiError";
    this.status = status;
  }
}

export type CallGeminiJsonOptions = {
  agentName: string;
  prompt: string;
  systemInstruction: string;
  apiKey: string;
  model: string;
  temperature?: number;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function normalizeGeminiModel(model: string): string {
  return model.trim().replace(/^models\//i, "") || DEFAULT_GEMINI_MODEL;
}

export function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

function parseRetryAfterSeconds(headerValue: string | null): number | null {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return null;
  }
  const seconds = Number.parseFloat(trimmed);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > GEMINI_RETRY_AFTER_MAX_SECS) {
    return null;
  }
  return seconds;
}

function computeGeminiRetryDelaySec(attempt: number, retryAfterHeader: string | null): number {
  const retryAfterSec = parseRetryAfterSeconds(retryAfterHeader);
  if (retryAfterSec !== null) {
    return retryAfterSec;
  }
  const baseSec = GEMINI_BACKOFF_SECS[Math.min(attempt - 1, GEMINI_BACKOFF_SECS.length - 1)];
  return baseSec + Math.random() * GEMINI_JITTER_MAX_SECS;
}

async function fetchGeminiResponseWithRetry(
  agentName: string,
  model: string,
  payloadJson: string,
  apiKey: string,
): Promise<Response> {
  const normalizedModel = normalizeGeminiModel(model);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(normalizedModel)}:generateContent`;

  for (let attempt = 1; attempt <= GEMINI_MAX_ATTEMPTS; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: payloadJson,
        signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const networkErr = new GeminiApiError(
        `[Gemini:${agentName}] API request failed (model=${normalizedModel}): ${msg}`,
        null,
      );
      if (attempt < GEMINI_MAX_ATTEMPTS) {
        const delaySec = computeGeminiRetryDelaySec(attempt, null);
        console.warn(
          `[Gemini:${agentName} retry ${attempt}/${GEMINI_MAX_ATTEMPTS}] network/timeout (${msg}, model=${normalizedModel}), waiting ${delaySec.toFixed(1)}s...`,
        );
        await sleep(delaySec * 1000);
        continue;
      }
      throw networkErr;
    }

    if (response.ok) {
      return response;
    }

    const bodyText = await response.text().catch(() => "");
    const safeSnippet = bodyText.slice(0, 300).replace(/\s+/g, " ").trim();
    const httpErr = new GeminiApiError(
      `[Gemini:${agentName}] API returned HTTP ${response.status} (model=${normalizedModel})${safeSnippet ? `: ${safeSnippet}` : ""}`,
      response.status,
    );

    if (!GEMINI_RETRYABLE_STATUSES.has(response.status) || attempt >= GEMINI_MAX_ATTEMPTS) {
      throw httpErr;
    }

    const delaySec = computeGeminiRetryDelaySec(attempt, response.headers.get("retry-after"));
    console.warn(
      `[Gemini:${agentName} retry ${attempt}/${GEMINI_MAX_ATTEMPTS}] HTTP ${response.status} (model=${normalizedModel}), waiting ${delaySec.toFixed(1)}s...`,
    );
    await sleep(delaySec * 1000);
  }

  throw new GeminiApiError(
    `[Gemini:${agentName}] API exhausted ${GEMINI_MAX_ATTEMPTS} attempts (model=${normalizedModel})`,
    null,
  );
}

async function executeGeminiJsonPayload<T>(params: {
  agentName: string;
  payloadJson: string;
  apiKey: string;
  primaryModel: string;
}): Promise<{ parsed: T; rawText: string }> {
  const { agentName, payloadJson, apiKey, primaryModel } = params;

  let response: Response;
  try {
    response = await fetchGeminiResponseWithRetry(agentName, primaryModel, payloadJson, apiKey);
  } catch (err) {
    const rawFallback = process.env.GEMINI_FALLBACK_MODEL?.trim() ?? "";
    const fallbackModel = rawFallback ? normalizeGeminiModel(rawFallback) : "";
    const canFallback =
      err instanceof GeminiApiError &&
      err.status !== null &&
      GEMINI_FALLBACK_STATUSES.has(err.status) &&
      fallbackModel.length > 0 &&
      fallbackModel !== primaryModel;

    if (!canFallback) {
      throw err;
    }

    console.warn(
      `[Gemini:${agentName} fallback] Primary model "${primaryModel}" failed with HTTP ${err.status}; retrying with GEMINI_FALLBACK_MODEL="${fallbackModel}"...`,
    );
    response = await fetchGeminiResponseWithRetry(agentName, fallbackModel, payloadJson, apiKey);
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string }>;
      };
      finishReason?: string;
    }>;
  };

  const rawPartText =
    data.candidates?.[0]?.content?.parts
      ?.map((part) => part.text ?? "")
      .join("")
      .trim() ?? "";

  if (!rawPartText) {
    const reason = data.candidates?.[0]?.finishReason ?? "unknown";
    throw new Error(`[Gemini:${agentName}] API returned empty content (finishReason: ${reason})`);
  }

  const cleaned = stripJsonFences(rawPartText);
  try {
    const parsed = JSON.parse(cleaned) as T;
    return { parsed, rawText: cleaned };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `[Gemini:${agentName}] API returned invalid JSON (${msg}): ${cleaned.slice(0, 240)}`,
    );
  }
}

export async function callGeminiJson<T>(
  options: CallGeminiJsonOptions,
): Promise<{ parsed: T; rawText: string }> {
  const { agentName, prompt, systemInstruction, apiKey, model, temperature = 0.7 } = options;
  const primaryModel = normalizeGeminiModel(model);
  const payloadJson = JSON.stringify({
    systemInstruction: {
      parts: [{ text: systemInstruction }],
    },
    contents: [
      {
        role: "user",
        parts: [{ text: prompt }],
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      temperature,
    },
  });

  return executeGeminiJsonPayload<T>({
    agentName,
    payloadJson,
    apiKey,
    primaryModel,
  });
}

export type GeminiInlineImage = {
  mimeType: string;
  dataBase64: string;
  label?: string;
};

export type GenerateGeminiJsonWithImagesOptions = {
  agentName: string;
  prompt: string;
  images: GeminiInlineImage[];
  systemInstruction?: string;
  apiKey: string;
  model?: string;
  temperature?: number;
};

export async function generateGeminiJsonWithImages<T>(
  options: GenerateGeminiJsonWithImagesOptions,
): Promise<{ parsed: T; rawText: string }> {
  const {
    agentName,
    prompt,
    images,
    systemInstruction,
    apiKey,
    model,
    temperature = 0.2,
  } = options;

  const selectedModel =
    process.env.GEMINI_VISION_MODEL?.trim() ||
    model?.trim() ||
    process.env.GEMINI_MODEL?.trim() ||
    DEFAULT_GEMINI_MODEL;
  const primaryModel = normalizeGeminiModel(selectedModel);

  const parts: Array<
    | { text: string }
    | { inline_data: { mime_type: string; data: string } }
  > = [{ text: prompt }];

  images.forEach((img, idx) => {
    parts.push({ text: img.label ?? `Candidate image index ${idx}` });
    parts.push({
      inline_data: {
        mime_type: img.mimeType,
        data: img.dataBase64,
      },
    });
  });

  const body: Record<string, unknown> = {
    contents: [
      {
        role: "user",
        parts,
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      temperature,
    },
  };
  if (systemInstruction?.trim()) {
    body.systemInstruction = {
      parts: [{ text: systemInstruction.trim() }],
    };
  }

  return executeGeminiJsonPayload<T>({
    agentName,
    payloadJson: JSON.stringify(body),
    apiKey,
    primaryModel,
  });
}
