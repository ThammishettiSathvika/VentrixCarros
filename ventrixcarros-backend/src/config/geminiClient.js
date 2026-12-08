let client;

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    const error = new Error("Gemini is not configured. Check the backend environment.");
    error.status = 503;
    error.provider = "gemini";
    error.fallbackEligible = true;
    throw error;
  }

  if (!client) {
    const { GoogleGenAI } = require("@google/genai");
    client = new GoogleGenAI({ apiKey });
  }

  return client;
}

module.exports = { getGeminiClient };
