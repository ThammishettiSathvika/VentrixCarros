const test = require("node:test");
const assert = require("node:assert/strict");

const geminiClient = require("../src/config/geminiClient");
const geminiService = require("../src/services/geminiService");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

function setEnvironment(name, value, t) {
  const original = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  t.after(() => {
    if (original === undefined) delete process.env[name];
    else process.env[name] = original;
  });
}

test("Gemini text generation preserves the text response format", async (t) => {
  setEnvironment("GEMINI_MODEL", "mock-gemini-model", t);
  let request;
  let calls = 0;
  replace(
    geminiClient,
    "getGeminiClient",
    () => ({
      models: {
        generateContent: async (value) => {
          calls += 1;
          request = value;
          return { text: "  generated text  " };
        },
      },
    }),
    t
  );

  const result = await geminiService.generateText(
    "Follow these instructions.",
    { topic: "example" },
    450
  );

  assert.equal(result, "generated text");
  assert.equal(calls, 1);
  assert.equal(request.model, "mock-gemini-model");
  assert.equal(request.contents, JSON.stringify({ topic: "example" }));
  assert.equal(request.config.systemInstruction, "Follow these instructions.");
  assert.equal(request.config.maxOutputTokens, 450);
  assert.equal(request.config.httpOptions.retryOptions.attempts, 1);
  assert.deepEqual(
    request.config.httpOptions.retryOptions.httpStatusCodes,
    [503]
  );
});

test("Gemini retries a temporary 503 once and succeeds", async (t) => {
  let calls = 0;
  replace(
    geminiClient,
    "getGeminiClient",
    () => ({
      models: {
        generateContent: async () => {
          calls += 1;
          if (calls === 1) {
            throw Object.assign(new Error("temporary provider overload"), {
              status: 503,
            });
          }
          return { text: "recovered" };
        },
      },
    }),
    t
  );

  assert.equal(
    await geminiService.generateText("instructions", "input"),
    "recovered"
  );
  assert.equal(calls, 2);
});

test("Gemini stops after three 503 attempts and returns sanitized diagnostics", async (t) => {
  let calls = 0;
  replace(
    geminiClient,
    "getGeminiClient",
    () => ({
      models: {
        generateContent: async () => {
          calls += 1;
          throw Object.assign(new Error("RAW PROVIDER RESPONSE"), {
            status: 503,
            code: "UNAVAILABLE",
          });
        },
      },
    }),
    t
  );

  await assert.rejects(
    geminiService.generateText("instructions", "input"),
    (error) => {
      assert.equal(calls, 3);
      assert.equal(error.status, 503);
      assert.equal(error.geminiHttpStatus, 503);
      assert.equal(error.geminiErrorCategory, "provider_unavailable");
      assert.equal(error.message.includes("RAW PROVIDER RESPONSE"), false);
      return true;
    }
  );
});

test("Gemini does not retry 400 or 401 errors", async (t) => {
  let status = 400;
  let calls = 0;
  replace(
    geminiClient,
    "getGeminiClient",
    () => ({
      models: {
        generateContent: async () => {
          calls += 1;
          throw Object.assign(new Error("provider rejected request"), {
            status,
          });
        },
      },
    }),
    t
  );

  for (const nonRetryableStatus of [400, 401]) {
    status = nonRetryableStatus;
    calls = 0;
    await assert.rejects(
      geminiService.generateText("instructions", "input"),
      (error) => error.status === nonRetryableStatus
    );
    assert.equal(calls, 1);
  }
});

test("Gemini honors Retry-After for a 503 retry", async (t) => {
  let calls = 0;
  replace(
    globalThis,
    "fetch",
    async () => ({
      status: 503,
      headers: {
        get: (name) => (name === "retry-after" ? "1" : null),
      },
    }),
    t
  );
  replace(
    geminiClient,
    "getGeminiClient",
    () => ({
      models: {
        generateContent: async (request) => {
          calls += 1;
          if (calls === 1) {
            await request.config.httpOptions.fetch("https://mock.invalid", {});
            throw Object.assign(new Error("temporary provider overload"), {
              status: 503,
            });
          }
          return { text: "recovered" };
        },
      },
    }),
    t
  );

  const startedAt = Date.now();
  assert.equal(
    await geminiService.generateText("instructions", "input"),
    "recovered"
  );

  assert.equal(calls, 2);
  assert.ok(Date.now() - startedAt >= 900);
});

test("Gemini JSON generation uses the supplied schema and parses an object", async (t) => {
  const schema = {
    type: "object",
    properties: { result: { type: "string" } },
    required: ["result"],
    additionalProperties: false,
  };
  let request;
  replace(
    geminiClient,
    "getGeminiClient",
    () => ({
      models: {
        generateContent: async (value) => {
          request = value;
          return { text: '{"result":"ok"}' };
        },
      },
    }),
    t
  );

  const result = await geminiService.generateJSON(
    "Return JSON.",
    "input",
    "example_schema",
    schema,
    300
  );

  assert.deepEqual(result, { result: "ok" });
  assert.equal(request.config.responseMimeType, "application/json");
  assert.equal(request.config.responseJsonSchema, schema);
  assert.equal(request.config.maxOutputTokens, 300);
});

test("Gemini JSON generation reports malformed JSON without exposing provider details", async (t) => {
  replace(
    geminiClient,
    "getGeminiClient",
    () => ({
      models: {
        generateContent: async () => ({ text: "not-json" }),
      },
    }),
    t
  );

  await assert.rejects(
    geminiService.generateJSON("Return JSON.", "input", "schema", {
      type: "object",
      properties: {},
      required: [],
    }),
    (error) =>
      error.provider === "gemini" &&
      error.fallbackEligible === false &&
      error.message === "Gemini returned invalid JSON."
  );
});

test("Gemini API errors preserve safe diagnostics without exposing raw details", async (t) => {
  const rawError = Object.assign(
    new Error("RAW PROVIDER BODY WITH DUMMY_SECRET_AND_PROMPT"),
    {
      status: 429,
      code: "RESOURCE_EXHAUSTED",
      response: {
        headers: { authorization: "DUMMY_SECRET" },
        data: { prompt: "private prompt", message: "private provider response" },
      },
    }
  );
  replace(
    geminiClient,
    "getGeminiClient",
    () => ({
      models: {
        generateContent: async () => {
          throw rawError;
        },
      },
    }),
    t
  );

  await assert.rejects(
    geminiService.generateText("private instructions", "private prompt"),
    (error) => {
      assert.equal(error.status, 429);
      assert.equal(error.geminiHttpStatus, 429);
      assert.equal(error.geminiErrorCode, "RESOURCE_EXHAUSTED");
      assert.equal(error.geminiErrorCategory, "quota_or_rate_limit");
      assert.match(error.message, /Gemini could not complete the request/);
      assert.equal(error.message.includes("DUMMY_SECRET"), false);
      assert.equal(error.message.includes("private prompt"), false);
      assert.equal(JSON.stringify(error).includes("RESOURCE_EXHAUSTED"), false);
      assert.equal(JSON.stringify(error).includes("DUMMY_SECRET"), false);
      assert.equal(JSON.stringify(error).includes("private prompt"), false);
      return true;
    }
  );
});

test("Gemini API errors use a generic status when the SDK provides none", async (t) => {
  replace(
    geminiClient,
    "getGeminiClient",
    () => ({
      models: {
        generateContent: async () => {
          const error = new Error("Sensitive transport detail");
          error.code = "SENSITIVE_VALUE";
          throw error;
        },
      },
    }),
    t
  );

  await assert.rejects(
    geminiService.generateText("instructions", "input"),
    (error) => {
      assert.equal(error.status, 502);
      assert.equal(error.geminiHttpStatus, undefined);
      assert.equal(error.geminiErrorCode, undefined);
      assert.equal(error.geminiErrorCategory, "provider_error");
      assert.equal(error.message.includes("Sensitive transport detail"), false);
      return true;
    }
  );
});

test("Gemini client requires a backend API key", (t) => {
  setEnvironment("GEMINI_API_KEY", undefined, t);

  assert.throws(
    () => geminiClient.getGeminiClient(),
    (error) =>
      error.status === 503 &&
      error.provider === "gemini" &&
      !error.message.includes("key value")
  );
});
