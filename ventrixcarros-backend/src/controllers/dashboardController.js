const dashboardService = require("../services/dashboardService");

async function getRecruiterSummary(req, res, next) {
  try {
    const summary = await dashboardService.getRecruiterSummary(req.user.id);

    res.json({
      success: true,
      ...summary,
    });
  } catch (error) {
    next(error);
  }
}

async function getRecruitmentWorkflow(req, res, next) {
  try {
    const workflow = await dashboardService.getRecruitmentWorkflow(
      req.user.id,
      {
        jobId: req.query.jobId,
      }
    );

    res.json({
      success: true,
      ...workflow,
    });
  } catch (error) {
    next(error);
  }
}

module.exports = { getRecruiterSummary, getRecruitmentWorkflow };