
const express = require("express");
const { body, validationResult } = require("express-validator");
const supportController = require("../controllers/supportController");
const optionalAuth = require("../middleware/optionalAuth");
const authenticateToken = require("../middleware/auth");

const router = express.Router();

function rejectInvalidInput(req, res, next) {
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      message: "Please check the support request information.",
      errors: errors.array().map((error) => ({
        field: error.path,
        message: error.msg,
      })),
    });
  }

  next();
}

// Submit a customer support query
router.post(
  "/",
  optionalAuth,
  [
    body("customer_name").trim().notEmpty().isLength({ max: 150 }),
    body("phone_number").trim().notEmpty().isLength({ max: 20 }),
    body("email").isEmail().normalizeEmail(),
    body("company_name").optional().trim().isLength({ max: 150 }),
    body("subject").trim().notEmpty().isLength({ max: 200 }),
    body("description").trim().isLength({ min: 10, max: 5000 }),
    body("priority").optional().isIn(["low", "medium", "high"]),
  ],
  rejectInvalidInput,
  supportController.createQuery
);

// Get support queries belonging only to the logged-in customer
router.get(
  "/my-tickets",
  authenticateToken,
  supportController.getMyTickets
);

module.exports = router;
