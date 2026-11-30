const Candidate = require("../models/Candidate");
const Job = require("../models/Job");
const Shortlist = require("../models/Shortlist");
const User = require("../models/User");
const Application = require("../models/Application");
const Company = require("../models/Company");
const { sendCandidateShortlistedEmail } = require("./emailService");
const { Op } = require("sequelize");

const shortlistInFlight = new Map();

async function performAddToShortlist(userId, jobId, candidateId) {
  const user = await User.findByPk(userId);

  if (!user || user.role !== "recruiter" || !user.company_id) {
    const error = new Error("Recruiter account must be linked to a company.");
    error.status = 403;
    throw error;
  }

  const job = await Job.findOne({
    where: { id: jobId, company_id: user.company_id },
  });

  if (!job) {
    const error = new Error("Job was not found for your company.");
    error.status = 404;
    throw error;
  }

  const candidate = await Candidate.findByPk(candidateId);

  if (!candidate) {
    const error = new Error("Candidate was not found.");
    error.status = 404;
    throw error;
  }
  const application = await Application.findOne({
  where: {
    job_id: job.id,
    candidate_id: candidate.id,
    company_id: user.company_id,
  },
});

if (!application) {
  const error = new Error("This candidate has not applied to this job.");
  error.status = 404;
  throw error;
}

  const [existing] = await Shortlist.findOrCreate({
    where: {
      candidate_id: candidate.id,
      job_id: job.id,
      company_id: user.company_id,
    },
    defaults: {
      candidate_id: candidate.id,
      job_id: job.id,
      company_id: user.company_id,
      added_by: user.id,
    },
  });

  await application.update({ status: "shortlisted" });

  if (
    application.shortlist_email_sent_at ||
    application.shortlist_email_status === "sent"
  ) {
    return {
      entry: existing || await Shortlist.findOne({
        where: {
          candidate_id: candidate.id,
          job_id: job.id,
          company_id: user.company_id,
        },
      }),
      emailSent: false,
      alreadyNotified: true,
      emailStatus: "sent",
    };
  }

  if (application.shortlist_email_status !== "not_sent") {
    return {
      entry: existing,
      emailSent: false,
      alreadyNotified: false,
      emailStatus: application.shortlist_email_status || "sending",
    };
  }

  const [claimed] = await Application.update(
    { shortlist_email_status: "sending" },
    {
      where: {
        id: application.id,
        shortlist_email_status: "not_sent",
        shortlist_email_sent_at: { [Op.is]: null },
      },
    }
  );

  if (!claimed) {
    const refreshedApplication = await Application.findByPk(application.id);
    const emailStatus = refreshedApplication?.shortlist_email_status || "sending";
    return {
      entry: existing,
      emailSent: false,
      alreadyNotified: emailStatus === "sent",
      emailStatus,
    };
  }

  const company = await Company.findByPk(user.company_id);

  if (!company) {
    await application.update({ shortlist_email_status: "failed" });
    const error = new Error("Company was not found.");
    error.status = 404;
    throw error;
  }

  try {
    await sendCandidateShortlistedEmail({
      candidateName: candidate.name,
      candidateEmail: candidate.email,
      companyName: company.name,
      jobTitle: job.title,
    });
  } catch (error) {
    await application.update({ shortlist_email_status: "failed" });
    const emailError = new Error(
      "The candidate was shortlisted, but the congratulations email could not be delivered."
    );
    emailError.status = 502;
    emailError.shortlisted = true;
    emailError.emailSent = false;
    emailError.emailStatus = "failed";
    throw emailError;
  }

  await application.update({
    shortlist_email_sent_at: new Date(),
    shortlist_email_status: "sent",
  });

  return {
    entry: existing || await Shortlist.findOne({
      where: {
        candidate_id: candidate.id,
        job_id: job.id,
        company_id: user.company_id,
      },
    }),
    emailSent: true,
    alreadyNotified: false,
    emailStatus: "sent",
  };
}

async function addToShortlist(userId, jobId, candidateId) {
  const key = `${userId}:${jobId}:${candidateId}`;
  if (shortlistInFlight.has(key)) {
    return shortlistInFlight.get(key);
  }

  const operation = performAddToShortlist(userId, jobId, candidateId);
  shortlistInFlight.set(key, operation);

  try {
    return await operation;
  } finally {
    shortlistInFlight.delete(key);
  }
}

async function listShortlist(userId) {
  const user = await User.findByPk(userId);

  if (!user || user.role !== "recruiter" || !user.company_id) {
    const error = new Error("Recruiter account must be linked to a company.");
    error.status = 403;
    throw error;
  }

  return Shortlist.findAll({
    where: { company_id: user.company_id },
    include: [
      { model: Candidate, as: "candidate", attributes: ["id", "name", "email", "skills"] },
      { model: Job, as: "job", attributes: ["id", "title", "status"] },
    ],
    order: [["created_at", "DESC"]],
  });
}

module.exports = { addToShortlist, listShortlist };