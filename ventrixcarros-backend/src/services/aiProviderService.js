const geminiService = require("./geminiService");
const openAIService = require("./openaiService");
const MAX_CONCURRENT_AI = 3;
const MAX_AI_QUEUE = 30;
const MAX_QUEUE_WAIT = 30000;

let activeAIRequests = 0;
const aiQueue = [];

function processAIQueue() {
  while (
    activeAIRequests < MAX_CONCURRENT_AI &&
    aiQueue.length > 0
  ) {
    const task = aiQueue.shift();

    clearTimeout(task.timer);
    activeAIRequests++;

    Promise.resolve()
      .then(task.operation)
      .then(task.resolve, task.reject)
      .finally(() => {
        activeAIRequests--;
        processAIQueue();
      });
  }
}

function enqueueAIRequest(operation) {
  return new Promise((resolve, reject) => {
    if (aiQueue.length >= MAX_AI_QUEUE) {
      const error = new Error(
        "AI service is busy. Please try again shortly."
      );
      error.status = 503;
      reject(error);
      return;
    }

    const task = { operation, resolve, reject };

    task.timer = setTimeout(() => {
      const index = aiQueue.indexOf(task);

      if (index !== -1) {
        aiQueue.splice(index, 1);

        const error = new Error(
          "AI request waiting time exceeded. Please try again."
        );
        error.status = 503;
        reject(error);
      }
    }, MAX_QUEUE_WAIT);

    aiQueue.push(task);
    processAIQueue();
  });
}

function getProviderName(value, defaultValue, settingName) {
  const provider = (value || defaultValue).trim().toLowerCase();
  if (provider === "gemini" || provider === "openai" || provider === "none") {
    return provider;
  }

  const error = new Error(`${settingName} must be gemini, openai, or none.`);
  error.status = 500;
  throw error;
}

function shouldUseOpenAIFallback(error) {
  const primaryProvider = getProviderName(
    process.env.AI_PROVIDER,
    "gemini",
    "AI_PROVIDER"
  );
  const fallbackProvider = getProviderName(
    process.env.AI_FALLBACK_PROVIDER,
    "none",
    "AI_FALLBACK_PROVIDER"
  );

  if (
    primaryProvider !== "gemini" ||
    fallbackProvider !== "openai" ||
    error.fallbackEligible === false
  ) {
    return false;
  }

  if (
    typeof openAIService.isQuotaUnavailable === "function" &&
    openAIService.isQuotaUnavailable()
  ) {
    return false;
  }

  return error.fallbackEligible === true;
}

async function executeAIRequest(method, args) {
  const primaryProvider = getProviderName(
    process.env.AI_PROVIDER,
    "gemini",
    "AI_PROVIDER"
  );
  const service =
    primaryProvider === "gemini" ? geminiService : openAIService;

  try {
    return await service[method](...args);
  } catch (error) {
    if (!shouldUseOpenAIFallback(error)) throw error;
    return openAIService[method](...args);
  }
}

function generate(method, args) {
  return enqueueAIRequest(() =>
    executeAIRequest(method, args)
  );
}
function generateText(instructions, input, maxOutputTokens = 1200) {
  return generate("generateText", [instructions, input, maxOutputTokens]);
}

function generateJSON(
  instructions,
  input,
  schemaName,
  schema,
  maxOutputTokens = 1200
) {
  return generate("generateJSON", [
    instructions,
    input,
    schemaName,
    schema,
    maxOutputTokens,
  ]);
}

module.exports = {
  generateText,
  generateJSON,
};
