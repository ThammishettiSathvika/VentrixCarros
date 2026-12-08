const express = require("express");
const { body, param, validationResult } = require("express-validator");
const authenticateToken = require("../middleware/auth");
const allowRoles = require("../middleware/roles");
const requireActiveSubscription = require("../middleware/requireActiveSubscription");
const jobController = require("../controllers/jobController");

const router = express.Router();


function rejectInvalidInput(req, res, next) {
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      message: "Please check the job information.",
      errors: errors.array().map((error) => ({
        field: error.path,
        message: error.msg,
      })),
    });
  }

  next();
}

router.get(
  "/admin",
  authenticateToken,
  allowRoles("admin"),
  jobController.listAllJobsForAdmin
);
router.get(
  "/mine",
  authenticateToken,
  allowRoles("recruiter"),
  requireActiveSubscription,
  jobController.listCompanyJobs
);
router.get("/", jobController.listActiveJobs);


router.post(
  "/",
  authenticateToken,
  allowRoles("recruiter"),
  requireActiveSubscription,
  [
    body("title").trim().notEmpty().withMessage("Job title is required."),
    body("department")
      .optional({ checkFalsy: true })
      .isString()
      .trim()
      .isLength({ max: 100 })
      .withMessage("Department must be 100 characters or fewer."),
    body("description")
      .trim()
      .isLength({ min: 10 })
      .withMessage("Description must be at least 10 characters."),
    body("job_type")
      .optional()
      .isIn(["full_time", "part_time", "contract", "internship"])
      .withMessage("Choose a valid job type."),
    body("number_of_vacancies")
      .optional()
      .isInt({ min: 1 })
      .withMessage("Number of vacancies must be a positive whole number."),
    body("skills")
      .optional()
      .isArray()
      .withMessage("Skills must be a list."),
    body("skills.*")
      .optional()
      .isString()
      .withMessage("Each skill must be text."),
    body("qualification")
      .optional({ checkFalsy: true })
      .isString()
      .trim()
      .isLength({ max: 5000 })
      .withMessage("Qualification must be 5000 characters or fewer."),
    body("screening_criteria")
      .optional()
      .isObject()
      .withMessage("Screening criteria must be an object."),
    body("screening_criteria.selectThreshold")
      .optional({ nullable: true })
      .isInt({ min: 0, max: 100 })
      .withMessage("The selection threshold must be from 0 to 100."),
    body("screening_criteria.rejectThreshold")
      .optional({ nullable: true })
      .isInt({ min: 0, max: 100 })
      .withMessage("The rejection threshold must be from 0 to 100."),
    body("screening_criteria.mandatorySkills")
      .optional()
      .isArray({ max: 30 })
      .withMessage("Mandatory skills must be a list of at most 30 items."),
    body("screening_criteria.mandatorySkills.*")
      .optional()
      .isString()
      .trim()
      .notEmpty()
      .isLength({ max: 150 }),
    body("screening_criteria.mandatoryQualifications")
      .optional()
      .isArray({ max: 30 })
      .withMessage("Mandatory qualifications must be a list of at most 30 items."),
    body("screening_criteria.mandatoryQualifications.*")
      .optional()
      .isString()
      .trim()
      .notEmpty()
      .isLength({ max: 150 }),
    body("status")
      .optional()
      .isIn(["draft", "active"])
      .withMessage("Status must be draft or active."),
  ],
  rejectInvalidInput,
  jobController.createJob
);
router.patch(
  "/:jobId/status",
  authenticateToken,
  allowRoles("recruiter"),
  requireActiveSubscription,
  [
    param("jobId")
      .isInt({ min: 1 })
      .withMessage("Job ID must be a positive number."),
    body("status")
      .isIn(["draft", "active", "closed"])
      .withMessage("Status must be draft, active, or closed."),
  ],
  rejectInvalidInput,
  jobController.updateJobStatus
);
router.patch(
  "/:jobId",
  authenticateToken,
  allowRoles("recruiter"),
  requireActiveSubscription,
  [
    param("jobId")
      .isInt({ min: 1 })
      .withMessage("Job ID must be a positive number."),
    body("title")
      .optional()
      .trim()
      .notEmpty()
      .withMessage("Job title cannot be empty."),
    body("department")
      .optional({ checkFalsy: true })
      .isString()
      .trim()
      .isLength({ max: 100 })
      .withMessage("Department must be 100 characters or fewer."),
    body("description")
      .optional()
      .trim()
      .isLength({ min: 10 })
      .withMessage("Description must be at least 10 characters."),
    body("job_type")
      .optional()
      .isIn(["full_time", "part_time", "contract", "internship"])
      .withMessage("Choose a valid job type."),
    body("skills")
      .optional()
      .isArray()
      .withMessage("Skills must be a list."),
    body("skills.*")
      .optional()
      .isString()
      .withMessage("Each skill must be text."),
    body("number_of_vacancies")
      .optional()
      .isInt({ min: 1 })
      .withMessage("Number of vacancies must be a positive whole number."),
    body("qualification")
      .optional({ checkFalsy: true })
      .isString()
      .trim()
      .isLength({ max: 5000 })
      .withMessage("Qualification must be 5000 characters or fewer."),
    body("screening_criteria")
      .optional()
      .isObject()
      .withMessage("Screening criteria must be an object."),
    body("screening_criteria.selectThreshold")
      .optional({ nullable: true })
      .isInt({ min: 0, max: 100 })
      .withMessage("The selection threshold must be from 0 to 100."),
    body("screening_criteria.rejectThreshold")
      .optional({ nullable: true })
      .isInt({ min: 0, max: 100 })
      .withMessage("The rejection threshold must be from 0 to 100."),
    body("screening_criteria.mandatorySkills")
      .optional()
      .isArray({ max: 30 })
      .withMessage("Mandatory skills must be a list of at most 30 items."),
    body("screening_criteria.mandatorySkills.*")
      .optional()
      .isString()
      .trim()
      .notEmpty()
      .isLength({ max: 150 }),
    body("screening_criteria.mandatoryQualifications")
      .optional()
      .isArray({ max: 30 })
      .withMessage("Mandatory qualifications must be a list of at most 30 items."),
    body("screening_criteria.mandatoryQualifications.*")
      .optional()
      .isString()
      .trim()
      .notEmpty()
      .isLength({ max: 150 }),
  ],
  rejectInvalidInput,
  jobController.updateJob
);
module.exports = router;