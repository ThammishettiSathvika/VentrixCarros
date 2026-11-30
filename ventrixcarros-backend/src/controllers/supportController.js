
const SupportQuery = require("../models/SupportQuery");
const SupportTicket = require("../models/SupportTicket");

// Automatically assign the customer's query to the correct department
function getDepartment(category, subject, description) {
  const selectedCategory = (category || "").toLowerCase();
  const text = `${subject} ${description}`.toLowerCase();

  if (
    selectedCategory === "technical issue" ||
    selectedCategory === "account / login issue" ||
    /technical|bug|error|not working|login|website|server|software|api|crash/.test(text)
  ) {
    return "IT / Technical";
  }

  if (
    selectedCategory === "subscription / payment" ||
    /payment|billing|invoice|refund/.test(text)
  ) {
    return "Billing";
  }

  if (/subscription|plan|renewal/.test(text)) {
    return "Subscription";
  }

  if (selectedCategory === "job / application related") {
    return "Recruitment Support";
  }

  return "General Support";
}

// Save a new customer enquiry
exports.createQuery = async (req, res, next) => {
  try {
    const {
      customer_name,
      phone_number,
      email,
      company_name,
      category,
      subject,
      description,
      priority,
    } = req.body;

    if (
      !customer_name?.trim() ||
      !phone_number?.trim() ||
      !email?.trim() ||
      !subject?.trim() ||
      !description?.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide all required customer support details.",
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid email address.",
      });
    }

    const selectedCategory = category?.trim() || "General Enquiry";

    const query = await SupportQuery.create({
      customer_name: customer_name.trim(),
      phone_number: phone_number.trim(),
      email: email.trim().toLowerCase(),
      company_name: company_name?.trim() || "Individual Customer",
      category: selectedCategory,
      subject: subject.trim(),
      description: description.trim(),
      user_id: req.user?.id || null,
      priority: ["low", "medium", "high"].includes(priority)
        ? priority
        : "medium",
      department: getDepartment(
        selectedCategory,
        subject,
        description
      ),
    });

    // Generate a unique customer-facing Ticket ID
    const ticketNumber = `VC-${new Date().getFullYear()}-${String(
      query.id
    ).padStart(6, "0")}`;

    query.ticket_number = ticketNumber;
    await query.save();

    return res.status(201).json({
      success: true,
      message: "Your customer support query has been submitted successfully.",
      ticket_number: ticketNumber,
      query,
    });
  } catch (error) {
    next(error);
  }
};

// Display all customer enquiries for telecallers
exports.getQueries = async (req, res, next) => {
  try {
    const queries = await SupportQuery.findAll({
      order: [["created_at", "DESC"]],
    });

    return res.status(200).json({
      success: true,
      queries,
    });
  } catch (error) {
    next(error);
  }
};

// Update call notes, status and follow-up
exports.updateQuery = async (req, res, next) => {
  try {
    const query = await SupportQuery.findByPk(req.params.id);

    if (!query) {
      return res.status(404).json({
        success: false,
        message: "Customer enquiry not found.",
      });
    }

    const { call_notes, status, follow_up_at, department } = req.body;

    if (
      status &&
      !["new", "contacted", "follow_up", "converted", "closed"].includes(status)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid enquiry status.",
      });
    }

    if (call_notes !== undefined) query.call_notes = call_notes;
    if (status !== undefined) query.status = status;
    if (follow_up_at !== undefined) query.follow_up_at = follow_up_at || null;
    if (department !== undefined) query.department = department;

    await query.save();

    return res.status(200).json({
      success: true,
      message: "Customer enquiry updated successfully.",
      query,
    });
  } catch (error) {
    next(error);
  }
};

// Convert a customer enquiry into a formal support ticket
exports.convertToTicket = async (req, res, next) => {
  try {
    const query = await SupportQuery.findByPk(req.params.id);

    if (!query) {
      return res.status(404).json({
        success: false,
        message: "Customer enquiry not found.",
      });
    }

    if (query.support_ticket_id) {
      return res.status(409).json({
        success: false,
        message: "A support ticket has already been created for this enquiry.",
      });
    }

    const ticket = await SupportTicket.create({
      company_name: query.company_name,
      contact_email: query.email,
      subject: query.subject,
      description: query.description,
      priority: query.priority,
      status: "open",
    });

    query.support_ticket_id = ticket.id;
    query.status = "converted";
    await query.save();

    return res.status(201).json({
      success: true,
      message: "Customer enquiry converted into a support ticket.",
      ticket,
      query,
    });
  } catch (error) {
    next(error);
  }
};

// Get support queries belonging only to the logged-in customer
exports.getMyTickets = async (req, res, next) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({
        success: false,
        message: "Please log in to view your support tickets.",
      });
    }

    const tickets = await SupportQuery.findAll({
      where: {
        user_id: req.user.id,
      },
      attributes: [
        "id",
        "ticket_number",
        "category",
        "subject",
        "description",
        "department",
        "status",
        "call_notes",
        "support_ticket_id",
        "created_at",
        "updated_at",
      ],
      order: [["created_at", "DESC"]],
    });

    return res.status(200).json({
      success: true,
      tickets,
    });
  } catch (error) {
    next(error);
  }
};
