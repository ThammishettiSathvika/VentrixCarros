const Application = require("../models/Application");
const Candidate = require("../models/Candidate");
const Job = require("../models/Job");
const User = require("../models/User");
const Company = require("../models/Company");
const resumeService = require("./resumeService");
const applicationWorkflowService = require("./applicationWorkflowService");

function isDuplicateApplicationError(error) {
  return error.name === "SequelizeUniqueConstraintError";
}

async function applyToJob(userId, jobId, options = {}) {
  const user = await User.findByPk(userId);

  if (!user || user.role !== "candidate") {
    const error = new Error("Candidate account was not found.");
    error.status = 404;
    throw error;
  }

  const candidate = await Candidate.findOne({
    where: { user_id: userId },
  });

  if (!candidate) {
    const error = new Error("Create your candidate profile before applying.");
    error.status = 400;
    throw error;
  }

  const job = await Job.findByPk(jobId);

  if (!job || job.status !== "active") {
    const error = new Error("This job is not available for applications.");
    error.status = 404;
    throw error;
  }

  const existingApplication = await Application.findOne({
    where: {
      job_id: job.id,
      candidate_id: candidate.id,
    },
  });

  if (existingApplication) {
    const error = new Error("You have already applied to this job.");
    error.status = 409;
    throw error;
  }

  if (options.resumeFile) {
    resumeService.validateResumeFile(options.resumeFile);
  }

  const communicationConsent =
    options.communicationConsent === true ||
    options.communicationConsent === "true";
  const screeningDetails = {
    resumeProcessing: options.resumeFile
      ? {
          status: "processing",
          startedAt: new Date().toISOString(),
          extractedData: null,
          reviewReasons: [],
        }
      : {
          status: "manual_review",
          processedAt: new Date().toISOString(),
          extractedData: null,
          reviewReasons: ["No resume was attached to the application."],
        },
    communicationConsent: {
      recruitmentEmail: {
        granted: communicationConsent,
        recordedAt: new Date().toISOString(),
        source: "candidate_application",
        policyVersion: "recruitment-email-v1",
      },
    },
  };

  let application;
  try {
    application = await Application.create({
      job_id: job.id,
      candidate_id: candidate.id,
      company_id: job.company_id,
      status: "submitted",
      screening_details: screeningDetails,
    });
  } catch (error) {
    if (isDuplicateApplicationError(error)) {
      const duplicateError = new Error("You have already applied to this job.");
      duplicateError.status = 409;
      throw duplicateError;
    }
    throw error;
  }

  if (!options.resumeFile) return application;

  try {
    const resumeProcessing = await resumeService.processResumeFile(
      options.resumeFile,
      user.email
    );
    await application.update({
      screening_details: {
        ...screeningDetails,
        resumeProcessing,
      },
    });
  } catch (error) {
    console.error(
      `Resume processing failed for application ${application.id} (status ${error.status || "unknown"}).`
    );
    await application.update({
      screening_details: {
        ...screeningDetails,
        resumeProcessing: {
          status: "manual_review",
          fileSha256: resumeService.validateResumeFile(options.resumeFile).sha256,
          processedAt: new Date().toISOString(),
          extractedData: null,
          reviewReasons: [
            "The resume could not be processed automatically; recruiter review is required.",
          ],
        },
      },
    });
  }

  return application;
}
async function listCompanyApplications(userId) {
  const user = await User.findByPk(userId);

  if (!user || user.role !== "recruiter" || !user.company_id) {
    const error = new Error("Recruiter account must be linked to a company.");
    error.status = 403;
    throw error;
  }

  return Application.findAll({
    where: { company_id: user.company_id },
    include: [
      {
        model: Candidate,
        as: "candidate",
        attributes: [
  "id",
  "name",
  "email",
  "phone",
  "location",
  "experience",
  "current_role",
  "expected_salary",
  "resume_url",
  "skills",
],
      },
      {
        model: Job,
        as: "job",
        attributes: ["id", "title", "status"],
      },
    ],
    order: [["created_at", "DESC"]],
  });
}
async function updateApplicationStatus(userId, applicationId, status, notes) {
  const [result] = await applicationWorkflowService.updateApplicationDecisions(
    userId,
    [{ applicationId, status, notes }]
  );
  return result.application;
}
async function listMyApplications(userId) {
  const candidate = await Candidate.findOne({
    where: { user_id: userId },
  });

  if (!candidate) {
    const error = new Error("Create your candidate profile before viewing applications.");
    error.status = 404;
    throw error;
  }

  return Application.findAll({
    where: { candidate_id: candidate.id },
    include: [
      {
        model: Job,
        as: "job",
        attributes: ["id", "title", "location", "status"],
      },
      {
        model: Company,
        as: "company",
        attributes: ["id", "name", "location"],
      },
    ],
    order: [["created_at", "DESC"]],
  });
}
module.exports = {
  applyToJob,
  listCompanyApplications,
  updateApplicationStatus,
  listMyApplications,
};