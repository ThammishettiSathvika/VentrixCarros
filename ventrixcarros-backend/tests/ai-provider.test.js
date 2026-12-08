const test = require("node:test");
const assert = require("node:assert/strict");

const geminiService = require("../src/services/geminiService");
const openAIService = require("../src/services/openaiService");
const aiProviderService = require("../src/services/aiProviderService");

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

test("Gemini is the default primary provider", async (t) => {
  setEnvironment("AI_PROVIDER", undefined, t);
  setEnvironment("AI_FALLBACK_PROVIDER", undefined, t);
  let geminiCalls = 0;
  let openAICalls = 0;
  replace(geminiService, "generateText", async () => {
    geminiCalls += 1;
    return "Gemini result";
  }, t);
  replace(openAIService, "generateText", async () => {
    openAICalls += 1;
    return "OpenAI result";
  }, t);

  assert.equal(await aiProviderService.generateText("instructions", "input"), "Gemini result");
  assert.equal(geminiCalls, 1);
  assert.equal(openAICalls, 0);
});

test("OpenAI is not called after a Gemini failure unless fallback is configured", async (t) => {
  setEnvironment("AI_PROVIDER", "gemini", t);
  setEnvironment("AI_FALLBACK_PROVIDER", "none", t);
  let openAICalls = 0;
  replace(
    geminiService,
    "generateJSON",
    async () => {
      const error = new Error("Gemini unavailable.");
      error.status = 503;
      error.provider = "gemini";
      error.fallbackEligible = true;
      throw error;
    },
    t
  );
  replace(openAIService, "generateJSON", async () => {
    openAICalls += 1;
    return {};
  }, t);

  await assert.rejects(aiProviderService.generateJSON("instructions", "input", "schema", {}));
  assert.equal(openAICalls, 0);
});

test("configured OpenAI fallback is skipped when its quota is known unavailable", async (t) => {
  setEnvironment("AI_PROVIDER", "gemini", t);
  setEnvironment("AI_FALLBACK_PROVIDER", "openai", t);
  let openAICalls = 0;
  replace(
    geminiService,
    "generateText",
    async () => {
      const error = new Error("Gemini unavailable.");
      error.status = 503;
      error.provider = "gemini";
      error.fallbackEligible = true;
      throw error;
    },
    t
  );
  replace(openAIService, "isQuotaUnavailable", () => true, t);
  replace(openAIService, "generateText", async () => {
    openAICalls += 1;
    return "OpenAI result";
  }, t);

  await assert.rejects(aiProviderService.generateText("instructions", "input"));
  assert.equal(openAICalls, 0);
});

test("configured OpenAI fallback handles eligible Gemini availability errors", async (t) => {
  setEnvironment("AI_PROVIDER", "gemini", t);
  setEnvironment("AI_FALLBACK_PROVIDER", "openai", t);
  replace(
    geminiService,
    "generateText",
    async () => {
      const error = new Error("Gemini unavailable.");
      error.status = 503;
      error.provider = "gemini";
      error.fallbackEligible = true;
      throw error;
    },
    t
  );
  replace(openAIService, "isQuotaUnavailable", () => false, t);
  replace(openAIService, "generateText", async () => "OpenAI fallback result", t);

  assert.equal(
    await aiProviderService.generateText("instructions", "input"),
    "OpenAI fallback result"
  );
});
