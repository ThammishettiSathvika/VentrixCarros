const getOpenAIClient = require("../config/openaiClient");

let quotaUnavailable = false;

function isQuotaError(error) {
  const code = error.code || error.type || error.error?.code;
  return error.status === 429 || code === "insufficient_quota";
}

function isQuotaUnavailable() {
  return quotaUnavailable;
}

async function generateText(instructions, input, maxOutputTokens = 1200) {
  const client = getOpenAIClient();

  try {
    const response = await client.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-6-luna",
      instructions,
      input: typeof input === "string" ? input : JSON.stringify(input),
      max_output_tokens: maxOutputTokens,
      }, {
  timeout: 30000,
  maxRetries: 0,
    });

    const text = response.output_text?.trim();

    if (!text) {
      const error = new Error("OpenAI returned an empty response.");
      error.status = 502;
      error.provider = "openai";
      throw error;
    }

    return text;
  } catch (error) {
    if (error.provider === "openai") throw error;

    if (isQuotaError(error)) quotaUnavailable = true;
    console.error("OpenAI request failed.");

    const apiError = new Error(
      "OpenAI could not complete the request. Check your API key, billing, and model settings."
    );
    apiError.status = error.status === 429 ? 429 : 502;
    apiError.provider = "openai";
    if (isQuotaError(error)) apiError.code = "insufficient_quota";
    throw apiError;
  }
}

async function generateJSON(
  instructions,
  input,
  schemaName,
  schema,
  maxOutputTokens = 1200
) {
  const client = getOpenAIClient();

  try {
    const response = await client.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-6-luna",
      instructions,
      input: typeof input === "string" ? input : JSON.stringify(input),
      max_output_tokens: maxOutputTokens,
      text: {
        format: {
          type: "json_schema",
          name: schemaName,
          strict: true,
                    schema,
        },
      },
    }, {
      timeout: 30000,
      maxRetries: 0,
    });

    const text = response.output_text?.trim();

    if (!text) {
      const error = new Error("OpenAI returned an empty response.");
      error.status = 502;
      error.provider = "openai";
      throw error;
    }

    return JSON.parse(text);
  } catch (error) {
    if (error.provider === "openai") throw error;

    if (isQuotaError(error)) quotaUnavailable = true;
    console.error("OpenAI structured request failed.");

    const apiError = new Error(
      "OpenAI could not complete the request. Check your API key, billing, and model settings."
    );
    apiError.status = error.status === 429 ? 429 : 502;
    apiError.provider = "openai";
    if (isQuotaError(error)) apiError.code = "insufficient_quota";
    throw apiError;
  }
}

module.exports = {
  generateText,
  generateJSON,
  isQuotaUnavailable,
};