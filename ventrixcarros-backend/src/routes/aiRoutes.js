const express = require("express");
const { body, validationResult } = require("express-validator");
const authenticateToken = require("../middleware/auth");
const allowRoles = require("../middleware/roles");
const requireActiveSubscription = require("../middleware/requireActiveSubscription");
const aiController = require("../controllers/aiController");
const multer = require("multer");

const resumeUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, callback) => {
    const allowedMimeTypes = [
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/msword",
      "text/plain",
    ];
    if (!allowedMimeTypes.includes(file.mimetype)) {
      const error = new Error("Resume must be PDF, DOC, DOCX, or TXT.");
      error.status = 400;
      return callback(error);
    }
    callback(null, true);
  },
});

const router = express.Router();

function rejectInvalidInput(req, res, next) {
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      message: "Please check the information you entered.",
      errors: errors.array().map((error) => ({
        field: error.path,
        message: error.msg,
      })),
    });
  }

  next();
}

const recruiterOnly = [
  authenticateToken,
  allowRoles("recruiter"),
  requireActiveSubscription,
];

router.post(
  "/screen",
  ...recruiterOnly,
  [
    body("jobId")
      .isInt({ min: 1 })
      .withMessage("Job ID must be a positive number."),
    body("candidateId")
      .optional()
      .isInt({ min: 1 })
      .withMessage("Candidate ID must be a positive number."),
  ],
  rejectInvalidInput,
  aiController.screenCandidates
);

router.post(
  "/screen-resume",
  ...recruiterOnly,
  resumeUpload.single("resume"),
  [
    body("jobId")
      .isInt({ min: 1 })
      .withMessage("Job ID must be a positive number."),
    body("candidateId")
      .isInt({ min: 1 })
      .withMessage("Candidate ID must be a positive number."),
  ],
  rejectInvalidInput,
  aiController.screenCandidateResume
);

router.post(
  "/job-description",
  ...recruiterOnly,
  [
    body("title")
      .trim()
      .notEmpty()
      .withMessage("Enter a job title.")
      .isLength({ max: 150 })
      .withMessage("Job title must be 150 characters or fewer."),
    body("department")
      .optional()
      .isString()
      .trim()
      .isLength({ max: 100 })
      .withMessage("Department must be 100 characters or fewer."),
    body("seniority").optional().isString().isLength({ max: 100 }),
    body("skills")
      .optional()
      .isArray({ max: 30 })
      .withMessage("Skills must be a list of at most 30 items."),
    body("skills.*")
      .optional()
      .isString()
      .trim()
      .notEmpty()
      .isLength({ max: 150 }),
    body("location").optional().isString().isLength({ max: 150 }),
    body("employmentType").optional().isString().isLength({ max: 50 }),
    body("extraDetails").optional().isString().isLength({ max: 2000 }),
  ],
  rejectInvalidInput,
  aiController.generateJobDescription
);

router.post(
  "/email-draft",
  ...recruiterOnly,
  [
    body("prompt")
      .trim()
      .notEmpty()
      .withMessage("Describe the email you want to generate.")
      .isLength({ max: 2000 })
      .withMessage("Email prompt must be 2000 characters or fewer."),
    body("applicationId")
      .optional({ checkFalsy: true })
      .isInt({ min: 1 })
      .withMessage("Application ID must be a positive number."),
  ],
  rejectInvalidInput,
  aiController.generateEmailDraft
);

router.post(
  "/interview-questions",
  ...recruiterOnly,
  [
    body("jobId")
      .isInt({ min: 1 })
      .withMessage("Job ID must be a positive number."),
    body("questionCount")
      .optional()
      .isInt({ min: 3, max: 12 })
      .withMessage("Question count must be from 3 to 12."),
  ],
  rejectInvalidInput,
  aiController.generateInterviewQuestions
);

router.post(
  "/skill-gap",
  ...recruiterOnly,
  [
    body("jobId")
      .isInt({ min: 1 })
      .withMessage("Job ID must be a positive number."),
    body("candidateId")
      .isInt({ min: 1 })
      .withMessage("Candidate ID must be a positive number."),
  ],
  rejectInvalidInput,
  aiController.analyzeSkillGap
);

router.post(
  "/bias-check",
  ...recruiterOnly,
  [
    body("jobId")
      .isInt({ min: 1 })
      .withMessage("Job ID must be a positive number."),
  ],
  rejectInvalidInput,
  aiController.checkJobDescriptionBias
);

router.post(
  "/time-to-hire",
  ...recruiterOnly,
  aiController.optimizeHiringWorkflow
);

module.exports = router;