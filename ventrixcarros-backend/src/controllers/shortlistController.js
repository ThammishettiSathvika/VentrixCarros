const shortlistService = require("../services/shortlistService");

async function addToShortlist(req, res, next) {
  try {
    const result = await shortlistService.addToShortlist(
      req.user.id,
      Number(req.params.jobId),
      Number(req.body.candidateId)
    );

    res.status(201).json({
      success: true,
      message: result.alreadyNotified
        ? "Candidate is already shortlisted and was already emailed."
        : result.emailSent
          ? "Candidate shortlisted and congratulations email sent."
          : `Candidate shortlisted; email status: ${result.emailStatus || "not sent"}.`,
      entry: result.entry,
      emailSent: result.emailSent,
      alreadyNotified: result.alreadyNotified,
      emailStatus: result.emailStatus,
    });
  } catch (error) {
    if (error.shortlisted) {
      return res.status(error.status || 502).json({
        success: false,
        shortlisted: true,
        emailSent: false,
        emailStatus: error.emailStatus || "failed",
        message: error.message,
      });
    }
    next(error);
  }
}

async function listShortlist(req, res, next) {
  try {
    const entries = await shortlistService.listShortlist(req.user.id);

    res.json({
      success: true,
      entries,
    });
  } catch (error) {
    next(error);
  }
}

module.exports = { addToShortlist, listShortlist };