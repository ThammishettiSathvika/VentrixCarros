const geminiClient = require("../config/geminiClient");

function providerError(message, status, fallbackEligible) {
  const error = new Error(message);
  error.status = status;
  error.provider = "gemini";
  error.fallbackEligible = fallbackEligible;
  return error;
}

const safeProviderCodes = new Set([
  "ABORTED",
  "ALREADY_EXISTS",
  "CANCELLED",
  "DATA_LOSS",
  "DEADLINE_EXCEEDED",
  "ECONNRESET",
  "EAI_AGAIN",
  "ENOTFOUND",
  "ETIMEDOUT",
  "FAILED_PRECONDITION",
  "INTERNAL",
  "INVALID_ARGUMENT",
  "NOT_FOUND",
  "OUT_OF_RANGE",
  "PERMISSION_DENIED",
  "RESOURCE_EXHAUSTED",
  "UNAUTHENTICATED",
  "UNAVAILABLE",
  "UNKNOWN",
  "UNIMPLEMENTED",
  "insufficient_quota",
  "invalid_api_key",
  "model_not_found",
  "rate_limit_exceeded",
]);

const safeCategories = new Set([
  "authentication",
  "invalid_request",
  "model_or_resource_not_found",
  "permission",
  "provider_error",
  "provider_unavailable",
  "quota_or_rate_limit",
  "timeout",
]);

function getSafeProviderCode(error) {
  const candidates = [
    error.code,
    error.error?.status,
    error.error?.code,
    error.cause?.code,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === "string" && safeProviderCodes.has(candidate)) {
      return candidate;
    }
  }

  return null;
}

function getErrorCategory(error, providerCode, status, hasHttpStatus) {
  if (
    typeof error.category === "string" &&
    safeCategories.has(error.category)
  ) {
    return error.category;
  }

  const codeCategories = {
    DEADLINE_EXCEEDED: "timeout",
    ECONNRESET: "provider_unavailable",
    EAI_AGAIN: "provider_unavailable",
    ENOTFOUND: "provider_unavailable",
    ETIMEDOUT: "timeout",
    INVALID_ARGUMENT: "invalid_request",
    NOT_FOUND: "model_or_resource_not_found",
    PERMISSION_DENIED: "permission",
    RESOURCE_EXHAUSTED: "quota_or_rate_limit",
    UNAUTHENTICATED: "authentication",
    UNAVAILABLE: "provider_unavailable",
    insufficient_quota: "quota_or_rate_limit",
    invalid_api_key: "authentication",
    model_not_found: "model_or_resource_not_found",
    rate_limit_exceeded: "quota_or_rate_limit",
  };
  if (providerCode && codeCategories[providerCode]) {
    return codeCategories[providerCode];
  }

  if (!hasHttpStatus) return "provider_error";
  if (status === 401) return "authentication";
  if (status === 403) return "permission";
  if (status === 404) return "model_or_resource_not_found";
  if (status === 408) return "timeout";
  if (status === 429) return "quota_or_rate_limit";
  if (status === 400) return "invalid_request";
  if (status >= 500) return "provider_unavailable";
  return "provider_error";
}

function attachSafeDiagnostics(error, httpStatus, providerCode, category) {
  const diagnostics = {
    geminiHttpStatus: httpStatus,
    geminiErrorCode: providerCode,
    geminiErrorCategory: category,
  };

  for (const [name, value] of Object.entries(diagnostics)) {
    if (value !== null) {
      Object.defineProperty(error, name, {
        value,
        enumerable: false,
      });
    }
  }
}

function inputText(input) {
  return typeof input === "string" ? input : JSON.stringify(input);
}

function isFallbackEligibleStatus(status) {
  return [429, 500, 502, 503, 504].includes(status);
}

const MAX_RETRY_ATTEMPTS = 3;
const INITIAL_RETRY_DELAY_MS = 250;
const MAX_RETRY_DELAY_MS = 2000;

function getHttpStatus(error) {
  const statusValue =
    error.status ||
    error.statusCode ||
    (typeof error.error?.code === "number" ? error.error.code : undefined);
  const status = Number(statusValue);

  return Number.isInteger(status) && status >= 100 && status <= 599
    ? status
    : null;
}

function parseRetryAfterMs(value, now = Date.now()) {
  if (typeof value !== "string" || !value.trim()) return null;

  const retryAfter = value.trim();
  if (/^\d+$/.test(retryAfter)) {
    const seconds = Number(retryAfter);
    return Number.isFinite(seconds) ? seconds * 1000 : null;
  }

  const retryAt = Date.parse(retryAfter);
  return Number.isNaN(retryAt) ? null : Math.max(0, retryAt - now);
}

function retryDelayMs(retryNumber, retryAfterMs) {
  const exponentialLimit = Math.min(
    MAX_RETRY_DELAY_MS,
    INITIAL_RETRY_DELAY_MS * 2 ** (retryNumber - 1)
  );
  const jitteredDelay = Math.round(
    exponentialLimit * (0.5 + Math.random() * 0.5)
  );

  if (retryAfterMs === null) return jitteredDelay;
  if (retryAfterMs > MAX_RETRY_DELAY_MS) return null;
  return Math.max(jitteredDelay, retryAfterMs);
}

function createRetryFetch() {
  let retryAfter;

  return {
    fetch: async (input, init) => {
      const timeoutSignal = AbortSignal.timeout(30000);

      const response = await globalThis.fetch(input, {
        ...init,
        signal: init?.signal
          ? AbortSignal.any([init.signal, timeoutSignal])
          : timeoutSignal,
      });

      retryAfter =
        response.status === 503
          ? response.headers.get("retry-after")
          : null;

      return response;
    },
    getRetryAfter: () => retryAfter,
  };
}

function waitForRetry(delayMs) {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

async function requestText(instructions, input, maxOutputTokens, schema) {
  try {
    let response;
    for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt += 1) {
      const retryFetch = createRetryFetch();

      try {
        response = await geminiClient
          .getGeminiClient()
          .models.generateContent({
            model: process.env.GEMINI_MODEL || "gemini-3.8-flash",
            contents: inputText(input),
            config: {
              systemInstruction: instructions,
              maxOutputTokens,
              ...(schema
                ? {
                    responseMimeType: "application/json",
                    responseJsonSchema: schema,
                  }
                : {}),
              httpOptions: {
                fetch: retryFetch.fetch,
                retryOptions: {
                  attempts: 1,
                  httpStatusCodes: [503],
                },
              },
            },
          });
        break;
      } catch (error) {
        if (
          error.provider === "gemini" ||
          getHttpStatus(error) !== 503 ||
          attempt === MAX_RETRY_ATTEMPTS
        ) {
          throw error;
        }

        const retryAfterMs = parseRetryAfterMs(
          retryFetch.getRetryAfter()
        );
        const delayMs = retryDelayMs(attempt, retryAfterMs);
        if (delayMs === null) throw error;

        await waitForRetry(delayMs);
      }
    }

    const text = response.text?.trim();
    if (!text) {
      throw providerError("Gemini returned an empty response.", 502, false);
    }

    return text;
  } catch (error) {
    if (error.provider === "gemini") throw error;

    const status = getHttpStatus(error);
    const hasHttpStatus = status !== null;
    const safeStatus = hasHttpStatus ? status : 502;
    const providerCode = getSafeProviderCode(error);
    const category = getErrorCategory(
      error,
      providerCode,
      safeStatus,
      hasHttpStatus
    );
    const safeError = providerError(
      "Gemini could not complete the request. Check the backend model and service configuration.",
      safeStatus,
      !hasHttpStatus || isFallbackEligibleStatus(safeStatus)
    );
    attachSafeDiagnostics(
      safeError,
      hasHttpStatus ? safeStatus : null,
      providerCode,
      category
    );
    throw safeError;
  }
}

async function generateText(instructions, input, maxOutputTokens = 1200) {
  return requestText(instructions, input, maxOutputTokens);
}

async function generateJSON(
  instructions,
  input,
  schemaName,
  schema,
  maxOutputTokens = 1200
) {
  const text = await requestText(instructions, input, maxOutputTokens, schema);

  try {
    return JSON.parse(text);
  } catch {
    throw providerError("Gemini returned invalid JSON.", 502, false);
  }
}

module.exports = {
  generateText,
  generateJSON,
};
