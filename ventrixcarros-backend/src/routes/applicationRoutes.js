const express = require("express");
const { body, param, validationResult } = require("express-validator");
const multer = require("multer");
const authenticateToken = require("../middleware/auth");
const allowRoles = require("../middleware/roles");
const requireActiveSubscription = require("../middleware/requireActiveSubscription");
const applicationController = require("../controllers/applicationController");
const resumeService = require("../services/resumeService");

const router = express.Router();
const resumeUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, callback) => {
    if (!resumeService.isAllowedResumeMetadata(file.originalname, file.mimetype)) {
      const error = new Error("Resume must be PDF, DOC, DOCX, or TXT.");
      error.status = 400;
      return callback(error);
    }

    callback(null, true);
  },
});

function uploadResume(req, res, next) {
  resumeUpload.single("resume")(req, res, (error) => {
    if (error) {
      if (error.code === "LIMIT_FILE_SIZE") error.status = 413;
      else if (!error.status) error.status = 400;
      return next(error);
    }

    next();
  });
}

function rejectInvalidInput(req, res, next) {
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      message: "Please check the application information.",
      errors: errors.array().map((error) => ({
        field: error.path,
        message: error.msg,
      })),
    });
  }

  next();
}
router.get(
  "/",
  authenticateToken,
  allowRoles("recruiter"),
  requireActiveSubscription,
  applicationController.listCompanyApplications
);
router.post(
  "/batch-decisions",
  authenticateToken,
  allowRoles("recruiter"),
  requireActiveSubscription,
  [
    body("decisions")
      .isArray({ min: 1, max: 25 })
      .withMessage("Submit between 1 and 25 application decisions."),
    body("decisions.*.applicationId")
      .isInt({ min: 1 })
      .withMessage("Application IDs must be positive numbers."),
    body("decisions.*.status")
      .isIn(["shortlisted", "rejected", "hired", "reviewing"])
      .withMessage("Choose a valid application decision."),
    body("decisions.*.notes")
      .optional()
      .isString()
      .isLength({ max: 5000 })
      .withMessage("Notes must be 5000 characters or fewer."),
  ],
  rejectInvalidInput,
  applicationController.updateApplicationDecisions
);
router.post(
  "/email-events/:eventId/retry",
  authenticateToken,
  allowRoles("recruiter"),
  requireActiveSubscription,
  [
    param("eventId")
      .isInt({ min: 1 })
      .withMessage("Email event ID must be a positive number."),
  ],
  rejectInvalidInput,
  applicationController.retryApplicationEmailEvent
);
router.post(
  "/:applicationId/rejection-email/draft",
  authenticateToken,
  allowRoles("recruiter"),
  requireActiveSubscription,
  [
    param("applicationId")
      .isInt({ min: 1 })
      .withMessage("Application ID must be a positive number."),
  ],
  rejectInvalidInput,
  applicationController.generateRejectionEmailDraft
);
router.post(
  "/:applicationId/rejection-email/send",
  authenticateToken,
  allowRoles("recruiter"),
  requireActiveSubscription,
  [
    param("applicationId")
      .isInt({ min: 1 })
      .withMessage("Application ID must be a positive number."),
    body("subject")
      .isString()
      .trim()
      .notEmpty()
      .isLength({ max: 200 })
      .custom((value) => !/[\r\n]/.test(value))
      .withMessage("Enter a valid email subject."),
    body("body")
      .isString()
      .trim()
      .notEmpty()
      .isLength({ max: 12000 })
      .withMessage("Email body is required and must be 12000 characters or fewer."),
  ],
  rejectInvalidInput,
  applicationController.queueRejectionEmail
);
router.post(
  "/:jobId",
  authenticateToken,
  allowRoles("candidate"),
  uploadResume,
  [param("jobId").isInt({ min: 1 }).withMessage("Job ID must be a positive number.")],
  body("communicationConsent")
    .optional()
    .isBoolean()
    .withMessage("Recruitment email consent must be true or false."),
  rejectInvalidInput,
  applicationController.applyToJob
);
router.patch(
  "/:applicationId/status",
  authenticateToken,
  allowRoles("recruiter"),
  requireActiveSubscription,
  [
    param("applicationId")
      .isInt({ min: 1 })
      .withMessage("Application ID must be a positive number."),
    body("status")
      .isIn(["submitted", "reviewing", "shortlisted", "rejected", "hired"])
      .withMessage("Choose a valid application status."),
    body("notes")
      .optional()
      .isString()
      .isLength({ max: 5000 })
      .withMessage("Notes must be 5000 characters or fewer."),
  ],
  rejectInvalidInput,
  applicationController.updateApplicationStatus
);
router.get(
  "/mine",
  authenticateToken,
  allowRoles("candidate"),
  applicationController.listMyApplications
);

module.exports = router;