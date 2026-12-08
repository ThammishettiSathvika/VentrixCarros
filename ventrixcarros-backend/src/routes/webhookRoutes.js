const express = require("express");
const webhookController = require("../controllers/webhookController");

const router = express.Router();

router.post("/resend", webhookController.handleResendWebhook);

module.exports = router;
