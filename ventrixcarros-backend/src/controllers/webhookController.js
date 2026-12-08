const resendWebhookService = require("../services/resendWebhookService");

async function handleResendWebhook(req, res, next) {
  try {
    if (!req.rawBody) {
      const error = new Error("Raw webhook body is unavailable.");
      error.status = 400;
      throw error;
    }
    const result = await resendWebhookService.processResendWebhook(
      req.rawBody,
      req.headers
    );
    res.json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
}

module.exports = { handleResendWebhook };
