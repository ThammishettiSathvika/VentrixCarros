const User = require("../models/User");
const Job = require("../models/Job");
const Application = require("../models/Application");
const Candidate = require("../models/Candidate");
const Shortlist = require("../models/Shortlist");
const Interview = require("../models/Interview");
const sequelize = require("../config/database");
const { QueryTypes } = require("sequelize");

async function getRecruiterSummary(userId) {
  const user = await User.findByPk(userId);

  if (!user) {
    const error = new Error("User account was not found.");
    error.status = 404;
    throw error;
  }

  if (user.role !== "recruiter" || !user.company_id) {
    const error = new Error("A recruiter account linked to a company is required.");
    error.status = 403;
    throw error;
  }

  const companyId = user.company_id;

  const [activeJobs, applications, shortlisted, interviews, recentApplications] =
    await Promise.all([
      Job.count({
        where: {
          company_id: companyId,
          status: "active",
        },
      }),

      Application.count({
        where: { company_id: companyId },
      }),

      Shortlist.count({
        where: { company_id: companyId },
      }),

      Interview.count({
        where: {
          company_id: companyId,
          status: "scheduled",
        },
      }),

      Application.findAll({
        where: { company_id: companyId },
        attributes: ["id", "status", "ai_score", "created_at"],
        include: [
          {
            model: Candidate,
            as: "candidate",
            attributes: ["id", "name", "experience", "current_role"],
          },
          {
            model: Job,
            as: "job",
            attributes: ["id", "title"],
          },
        ],
        order: [["created_at", "DESC"]],
        limit: 4,
      }),
    ]);

  return {
    stats: {
      activeJobs,
      applications,
      shortlisted,
      interviews,
    },
    recentCandidates: recentApplications.map((application) => ({
      applicationId: application.id,
      candidateId: application.candidate?.id ?? null,
      name: application.candidate?.name ?? "Candidate",
      experience: application.candidate?.experience ?? "",
      currentRole: application.candidate?.current_role ?? "",
      jobTitle: application.job?.title ?? "Job",
      aiScore:
        application.ai_score === null || application.ai_score === undefined
          ? null
          : Number(application.ai_score),
      status: application.status,
      appliedAt: application.created_at,
    })),
  };
}

async function getRecruitmentWorkflow(userId, filters = {}) {
  const user = await User.findByPk(userId);

  if (!user || user.role !== "recruiter" || !user.company_id) {
    const error = new Error("A recruiter account linked to a company is required.");
    error.status = user ? 403 : 404;
    throw error;
  }

  const companyId = user.company_id;
  const jobId = filters.jobId ? Number(filters.jobId) : null;
  const where = ["company_id = :companyId"];
  const replacements = { companyId };
  if (jobId !== null) {
    if (!Number.isSafeInteger(jobId) || jobId < 1) {
      const error = new Error("Job ID must be a positive number.");
      error.status = 400;
      throw error;
    }
    where.push("job_id = :jobId");
    replacements.jobId = jobId;
  }

  const [summary] = await sequelize.query(
    `SELECT
      COUNT(*) AS total_applications,
      COALESCE(SUM(
        CASE WHEN JSON_UNQUOTE(JSON_EXTRACT(screening_details, '$.decision')) IS NOT NULL
          AND JSON_UNQUOTE(JSON_EXTRACT(screening_details, '$.decision')) NOT IN ('null', '')
          THEN 1 ELSE 0 END
      ), 0) AS ai_screened,
      COALESCE(SUM(
        CASE WHEN status IN ('submitted', 'reviewing')
          THEN 1 ELSE 0 END
      ), 0) AS awaiting_review,
      COALESCE(SUM(CASE WHEN status = 'shortlisted' THEN 1 ELSE 0 END), 0) AS shortlisted,
      COALESCE(SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
      COALESCE(SUM(CASE WHEN status = 'hired' THEN 1 ELSE 0 END), 0) AS selected
    FROM applications
    WHERE ${where.join(" AND ")}`,
    {
      replacements,
      type: QueryTypes.SELECT,
    }
  );

  const jobs = await Job.findAll({
    where: { company_id: companyId },
    attributes: ["id", "title", "status"],
    order: [["created_at", "DESC"]],
  });
  return {
    metrics: {
      totalApplications: Number(summary.total_applications) || 0,
      aiScreened: Number(summary.ai_screened) || 0,
      awaitingReview: Number(summary.awaiting_review) || 0,
      shortlisted: Number(summary.shortlisted) || 0,
      rejected: Number(summary.rejected) || 0,
      selected: Number(summary.selected) || 0,
    },
    jobs,
  };
}

module.exports = { getRecruiterSummary, getRecruitmentWorkflow };