
const express = require("express");
const authenticateToken = require("../middleware/auth");
const allowRoles = require("../middleware/roles");
const supportController = require("../controllers/supportController");

const router = express.Router();

// Only telecallers and admins can access these routes
router.use(authenticateToken, allowRoles("telecaller", "admin"));

// View all customer enquiries
router.get("/queries", supportController.getQueries);

// Update call notes, status, department and follow-up
router.patch("/queries/:id", supportController.updateQuery);

// Convert an enquiry into a formal support ticket
router.post("/queries/:id/convert", supportController.convertToTicket);

module.exports = router;
