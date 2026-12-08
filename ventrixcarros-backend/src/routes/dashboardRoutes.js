const express = require("express");
const { query, validationResult } = require("express-validator");
const authenticateToken = require("../middleware/auth");
const allowRoles = require("../middleware/roles");
const requireActiveSubscription = require("../middleware/requireActiveSubscription");
const dashboardController = require("../controllers/dashboardController");

const router = express.Router();

router.get(
  "/summary",
  authenticateToken,
  allowRoles("recruiter"),
  requireActiveSubscription,
  dashboardController.getRecruiterSummary
);

router.get(
  "/workflow",
  authenticateToken,
  allowRoles("recruiter"),
  requireActiveSubscription,
  [
    query("jobId")
      .optional()
      .isInt({ min: 1 })
      .withMessage("Job ID must be a positive number."),
  ],
  (req, res, next) => {
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: "Please check the workflow filters.",
        errors: errors.array().map((error) => ({
          field: error.path,
          message: error.msg,
        })),
      });
    }

    next();
  },
  dashboardController.getRecruitmentWorkflow
);

module.exports = router;