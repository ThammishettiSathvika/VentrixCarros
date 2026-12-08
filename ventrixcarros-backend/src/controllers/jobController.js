const jobService = require("../services/jobService");

async function createJob(req, res, next) {
  try {
    const job = await jobService.createJob(req.user.id, req.body);

    res.status(201).json({
      success: true,
      message:
        job.status === "active"
          ? "Job posted successfully."
          : "Job saved as a draft.",
      job,
    });
  } catch (error) {
    next(error);
  }
}

async function listActiveJobs(req, res, next) {
  try {
    if (
      req.query.page === undefined &&
      req.query.limit === undefined
    ) {
      const jobs = await jobService.listActiveJobs();

      return res.json({
        success: true,
        jobs,
      });
    }

    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 20);

    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 10000 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid pagination parameters.",
      });
    }

    const result = await jobService.listActiveJobs({
      page,
      limit,
    });

    res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    next(error);
  }
}
async function listAllJobsForAdmin(req, res, next) {
  try {
    const jobs = await jobService.listAllJobsForAdmin();

    res.json({
      success: true,
      jobs,
    });
  } catch (error) {
    next(error);
  }
}
async function updateJobStatus(req, res, next) {
  try {
    const job = await jobService.updateJobStatus(
      req.user.id,
      Number(req.params.jobId),
      req.body.status
    );

    res.json({
      success: true,
      message: "Job status updated.",
      job,
    });
  } catch (error) {
    next(error);
  }
}
async function listCompanyJobs(req, res, next) {
  try {
    const jobs = await jobService.listCompanyJobs(req.user.id);
    res.json({ success: true, jobs });
  } catch (error) {
    next(error);
  }
}
async function updateJob(req, res, next) {
  try {
    const job = await jobService.updateJob(
      req.user.id,
      Number(req.params.jobId),
      req.body
    );

    res.json({
      success: true,
      message: "Job updated.",
      job,
    });
  } catch (error) {
    next(error);
  }
}
module.exports = {
  createJob,
  listActiveJobs,
  listAllJobsForAdmin,
  updateJobStatus,
  listCompanyJobs,
  updateJob,
};