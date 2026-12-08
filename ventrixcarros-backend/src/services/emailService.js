function getResendConfig() {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;

  if (!apiKey) {
    throw new Error("RESEND_API_KEY is missing from .env");
  }

  if (!from) {
    throw new Error("RESEND_FROM_EMAIL is missing from .env");
  }

  return { apiKey, from };
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[character]);
}

// Common email delivery function
async function sendEmail({
  email,
  subject,
  text,
  html,
  idempotencyKey,
}) {
  const { apiKey, from } = getResendConfig();

  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };

  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }

  let response;

  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers,
      body: JSON.stringify({
        from,
        to: [email],
        subject,
        text,
        html,
      }),
    });
  } catch {
    const error = new Error(
      "Email provider could not be reached."
    );

    error.retryable = true;

    throw error;
  }

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(
      result.message ||
      `Resend email request failed (${response.status}).`
    );

    error.status = response.status;

    error.retryable =
      response.status === 429 || response.status >= 500;

    throw error;
  }

  return {
    accepted: true,

    providerMessageId:
      typeof result.id === "string" && result.id.trim()
        ? result.id.trim()
        : null,
  };
}

// OTP verification email
async function sendOtpEmail(email, code) {
  await sendEmail({
    email,

    subject: "Your VentrixCarros verification code",

    text:
      `Your verification code is ${code}. ` +
      `It expires in 1 minute.`,

    html: `
      <p>Your VentrixCarros verification code is:</p>

      <p style="font-size:24px;font-weight:bold;letter-spacing:4px">
        ${escapeHTML(code)}
      </p>

      <p>This code expires in 1 minute.</p>
    `,
  });
}

// Company invitation email
async function sendCompanyInviteEmail(
  email,
  companyName,
  code
) {
  const safeCompanyName = escapeHTML(companyName);
  const safeEmail = escapeHTML(email);
  const safeCode = escapeHTML(code);

  await sendEmail({
    email,

    subject:
      `Invitation to join ${companyName} on VentrixCarros`,

    text:
      `${companyName} invited you to join its VentrixCarros team.\n\n` +
      `If you do not have a VentrixCarros account, open the signup page, ` +
      `use this email address (${email}), enter the invitation code, and ` +
      `leave the company name blank. The code is ${code} and expires in 24 hours.\n\n` +
      `If you already have a recruiter account that is not linked to a company, ` +
      `sign in, open Company Profile, and choose Accept invitation.`,

    html: `
      <p>
        <strong>${safeCompanyName}</strong> invited you to join
        its VentrixCarros team.
      </p>

      <p>
        If you do not have a VentrixCarros account, open the
        signup page, use this email address
        (<strong>${safeEmail}</strong>), enter the invitation
        code, and leave the company name blank.
      </p>

      <p>Your invitation code is:</p>

      <p style="font-size:24px;font-weight:bold;letter-spacing:4px">
        ${safeCode}
      </p>

      <p>The code expires in 24 hours.</p>

      <p>
        If you already have a recruiter account that is not
        linked to a company, sign in, open Company Profile,
        and choose <strong>Accept invitation</strong>.
      </p>
    `,
  });
}

// Company-specific subscription renewal reminder
async function sendRenewalReminderEmail(
  email,
  companyName,
  planName,
  expiryDate,
  idempotencyKey
) {
  const safeCompanyName = escapeHTML(companyName);
  const safePlanName = escapeHTML(planName);
  const safeExpiryDate = escapeHTML(expiryDate);

  return sendEmail({
    email,

    subject:
      `${companyName} - Subscription expires in 3 days | VentrixCarros`,

    idempotencyKey,

    text:
      `Dear ${companyName} Team,\n\n` +
      `Your VentrixCarros subscription will expire in 3 days.\n\n` +
      `Company Name: ${companyName}\n` +
      `Current Plan: ${planName}\n` +
      `Expiry Date: ${expiryDate}\n\n` +
      `Please renew your subscription before the expiry date ` +
      `to continue accessing our recruitment services without interruption.\n\n` +
      `Log in to your VentrixCarros account and visit the ` +
      `Subscription page to renew.\n\n` +
      `Thank you for choosing VentrixCarros.\n\n` +
      `Best regards,\nVentrixCarros Team`,

    html: `
      <div style="
        background:#f4f6fa;
        padding:24px;
        font-family:Arial,sans-serif;
      ">

        <div style="
          max-width:600px;
          margin:auto;
          background:#ffffff;
          border-radius:12px;
          overflow:hidden;
        ">

          <!-- Email header -->
          <div style="
            background:#101d38;
            padding:28px;
            text-align:center;
            color:#ffffff;
          ">

            <h1 style="margin:0;font-size:26px;">
              VentrixCarros
            </h1>

            <p style="margin:8px 0 0;color:#cbd5e1;">
              AI-Powered Recruitment Platform
            </p>

          </div>

          <!-- Email content -->
          <div style="padding:30px;color:#334155;">

            <h2 style="color:#101d38;">
              Subscription Renewal Reminder
            </h2>

            <p>
              Dear <strong>${safeCompanyName}</strong> Team,
            </p>

            <p>
              Your VentrixCarros subscription will expire in
              <strong>3 days.</strong>
            </p>

            <!-- Expiry warning -->
            <div style="
              background:#fff7ed;
              border:1px solid #fed7aa;
              border-radius:8px;
              padding:16px;
              margin:24px 0;
              color:#9a3412;
            ">
              Please renew your subscription before the expiry
              date to avoid interruption to your recruitment
              services.
            </div>

            <!-- Company subscription details -->
            <table style="
              width:100%;
              border-collapse:collapse;
              font-size:14px;
            ">

              <tr>
                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  Company Name
                </td>

                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  <strong>${safeCompanyName}</strong>
                </td>
              </tr>

              <tr>
                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  Current Plan
                </td>

                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  <strong>${safePlanName}</strong>
                </td>
              </tr>

              <tr>
                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  Expiry Date
                </td>

                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                  color:#dc2626;
                ">
                  <strong>${safeExpiryDate}</strong>
                </td>
              </tr>

            </table>

            <p style="margin-top:24px;">
              Log in to your VentrixCarros account and visit
              the <strong>Subscription</strong> page to renew
              your plan.
            </p>

            <p>
              Thank you for choosing VentrixCarros.
            </p>

            <p>
              Best regards,<br>
              <strong>VentrixCarros Team</strong>
            </p>

          </div>

          <!-- Email footer -->
          <div style="
            background:#101d38;
            color:#cbd5e1;
            padding:20px;
            text-align:center;
            font-size:12px;
          ">

            VentrixCarros | AI-Powered Recruitment Platform

            <br><br>

            This is an automated subscription notification.

          </div>

        </div>

      </div>
    `,
  });
}

// Company-specific subscription expired notification
async function sendSubscriptionExpiredEmail(
  email,
  companyName,
  planName,
  expiryDate,
  idempotencyKey
) {
  const safeCompanyName = escapeHTML(companyName);
  const safePlanName = escapeHTML(planName);
  const safeExpiryDate = escapeHTML(expiryDate);

  return sendEmail({
    email,

    subject:
      `${companyName} - Subscription Expired | VentrixCarros`,

    idempotencyKey,

    text:
      `Dear ${companyName} Team,\n\n` +
      `Your VentrixCarros subscription has expired.\n\n` +
      `Company Name: ${companyName}\n` +
      `Expired Plan: ${planName}\n` +
      `Expiry Date: ${expiryDate}\n\n` +
      `Access to subscription-based recruitment features is restricted.\n\n` +
      `Please renew your subscription to restore access to your plan's features.\n\n` +
      `Log in to your VentrixCarros account and visit the Subscription page to renew.\n\n` +
      `Thank you for choosing VentrixCarros.\n\n` +
      `Best regards,\nVentrixCarros Team`,

    html: `
      <div style="
        background:#f4f6fa;
        padding:24px;
        font-family:Arial,sans-serif;
      ">

        <div style="
          max-width:600px;
          margin:auto;
          background:#ffffff;
          border-radius:12px;
          overflow:hidden;
        ">

          <div style="
            background:#101d38;
            padding:28px;
            text-align:center;
            color:#ffffff;
          ">

            <h1 style="margin:0;font-size:26px;">
              VentrixCarros
            </h1>

            <p style="margin:8px 0 0;color:#cbd5e1;">
              AI-Powered Recruitment Platform
            </p>

          </div>

          <div style="padding:30px;color:#334155;">

            <h2 style="color:#dc2626;">
              Your Subscription Has Expired
            </h2>

            <p>
              Dear <strong>${safeCompanyName}</strong> Team,
            </p>

            <p>
              Your VentrixCarros subscription has expired.
            </p>

            <div style="
              background:#fef2f2;
              border:1px solid #fecaca;
              border-radius:8px;
              padding:16px;
              margin:24px 0;
              color:#991b1b;
            ">
              Access to subscription-based recruitment
              features is restricted. Please renew your
              subscription to restore access.
            </div>

            <table style="
              width:100%;
              border-collapse:collapse;
              font-size:14px;
            ">

              <tr>
                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  Company Name
                </td>

                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  <strong>${safeCompanyName}</strong>
                </td>
              </tr>

              <tr>
                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  Expired Plan
                </td>

                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  <strong>${safePlanName}</strong>
                </td>
              </tr>

              <tr>
                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  Expiry Date
                </td>

                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                  color:#dc2626;
                ">
                  <strong>${safeExpiryDate}</strong>
                </td>
              </tr>

              <tr>
                <td style="padding:12px;">
                  Subscription Status
                </td>

                <td style="padding:12px;color:#dc2626;">
                  <strong>Expired</strong>
                </td>
              </tr>

            </table>

            <h3 style="color:#101d38;">
              How to renew your subscription
            </h3>

            <ol style="line-height:1.8;">
              <li>Log in to your VentrixCarros account.</li>
              <li>Navigate to the Subscription page.</li>
              <li>Select your preferred subscription plan.</li>
              <li>Complete the payment process.</li>
            </ol>

            <p>
              Thank you for choosing VentrixCarros.
            </p>

            <p>
              Best regards,<br>
              <strong>VentrixCarros Team</strong>
            </p>

          </div>

          <div style="
            background:#101d38;
            color:#cbd5e1;
            padding:20px;
            text-align:center;
            font-size:12px;
          ">

            VentrixCarros | AI-Powered Recruitment Platform

            <br><br>

            This is an automated subscription notification.

          </div>

        </div>

      </div>
    `,
  });
}

// Company-specific successful subscription payment email
// Supports both first-time purchases and renewals
async function sendSubscriptionRenewedEmail(
  email,
  companyName,
  planName,
  expiryDate,
  idempotencyKey
) {
  const safeCompanyName = escapeHTML(companyName);
  const safePlanName = escapeHTML(planName);
  const safeExpiryDate = escapeHTML(expiryDate);

  return sendEmail({
    email,

    subject:
      `${companyName} - Subscription Payment Successful | VentrixCarros`,

    idempotencyKey,

    text:
      `Dear ${companyName} Team,\n\n` +
      `Your subscription payment has been successfully verified.\n\n` +
      `Company Name: ${companyName}\n` +
      `Subscription Plan: ${planName}\n` +
      `Subscription Expiry Date: ${expiryDate}\n` +
      `Payment Status: Successful\n` +
      `Subscription Status: Active\n\n` +
      `Your VentrixCarros subscription is now active.\n\n` +
      `You can access the recruitment features included in your subscription plan.\n\n` +
      `Log in to your VentrixCarros account to view your subscription details and billing history.\n\n` +
      `Thank you for choosing VentrixCarros.\n\n` +
      `Best regards,\nVentrixCarros Team`,

    html: `
      <div style="
        background:#f4f6fa;
        padding:24px;
        font-family:Arial,sans-serif;
      ">

        <div style="
          max-width:600px;
          margin:auto;
          background:#ffffff;
          border-radius:12px;
          overflow:hidden;
        ">

          <!-- Email header -->
          <div style="
            background:#101d38;
            padding:28px;
            text-align:center;
            color:#ffffff;
          ">

            <h1 style="margin:0;font-size:26px;">
              VentrixCarros
            </h1>

            <p style="margin:8px 0 0;color:#cbd5e1;">
              AI-Powered Recruitment Platform
            </p>

          </div>

          <!-- Email content -->
          <div style="padding:30px;color:#334155;">

            <h2 style="color:#15803d;">
              Subscription Payment Successful
            </h2>

            <p>
              Dear <strong>${safeCompanyName}</strong> Team,
            </p>

            <p>
              Your subscription payment has been
              successfully verified.
            </p>

            <!-- Payment confirmation -->
            <div style="
              background:#f0fdf4;
              border:1px solid #bbf7d0;
              border-radius:8px;
              padding:16px;
              margin:24px 0;
              color:#166534;
            ">

              <strong>Payment Successful</strong>

              <p style="margin:8px 0 0;">
                Your VentrixCarros subscription is now active.
              </p>

            </div>

            <!-- Subscription details -->
            <table style="
              width:100%;
              border-collapse:collapse;
              font-size:14px;
            ">

              <tr>
                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  Company Name
                </td>

                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  <strong>${safeCompanyName}</strong>
                </td>
              </tr>

              <tr>
                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  Subscription Plan
                </td>

                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  <strong>${safePlanName}</strong>
                </td>
              </tr>

              <tr>
                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  Subscription Expiry Date
                </td>

                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  <strong>${safeExpiryDate}</strong>
                </td>
              </tr>

              <tr>
                <td style="
                  padding:12px;
                  border-bottom:1px solid #e2e8f0;
                ">
                  Payment Status
                </td>

                <td style="
                  padding:12px;
                  color:#15803d;
                  border-bottom:1px solid #e2e8f0;
                ">
                  <strong>Successful</strong>
                </td>
              </tr>

              <tr>
                <td style="padding:12px;">
                  Subscription Status
                </td>

                <td style="padding:12px;color:#15803d;">
                  <strong>Active</strong>
                </td>
              </tr>

            </table>

            <h3 style="color:#101d38;">
              Your recruitment services
            </h3>

            <p>
              You can access the recruitment features
              included in your subscription plan.
            </p>

            <p>
              Log in to your VentrixCarros account to
              view your subscription details and
              billing history.
            </p>

            <p>
              Thank you for choosing VentrixCarros.
            </p>

            <p>
              Best regards,<br>
              <strong>VentrixCarros Team</strong>
            </p>

          </div>

          <!-- Email footer -->
          <div style="
            background:#101d38;
            color:#cbd5e1;
            padding:20px;
            text-align:center;
            font-size:12px;
          ">

            VentrixCarros | AI-Powered Recruitment Platform

            <br><br>

            This is an automated subscription notification.

          </div>

        </div>

      </div>
    `,
  });
}

// Candidate shortlisted email
async function sendCandidateShortlistedEmail({
  candidateName,
  candidateEmail,
  companyName,
  jobTitle,
}) {
  const safeCandidateName = escapeHTML(candidateName);
  const safeCompanyName = escapeHTML(companyName);
  const safeJobTitle = escapeHTML(jobTitle);

  await sendEmail({
    email: candidateEmail,

    subject:
      `Congratulations! You Have Been Shortlisted – ${companyName}`,

    text:
      `Dear ${candidateName},\n\n` +
      `Congratulations!\n\n` +
      `We are pleased to inform you that you have been shortlisted ` +
      `for the position of ${jobTitle} at ${companyName}.\n\n` +
      `After reviewing your profile, skills and qualifications, ` +
      `we are happy to inform you that your application has been shortlisted.\n\n` +
      `Our recruitment team will contact you shortly regarding ` +
      `the next steps in the selection process.\n\n` +
      `Thank you for your interest in ${companyName}.\n\n` +
      `Best regards,\n${companyName}\nRecruitment Team`,

    html: `
      <p>Dear <strong>${safeCandidateName}</strong>,</p>

      <p><strong>Congratulations!</strong></p>

      <p>
        We are pleased to inform you that you have been
        shortlisted for the position of
        <strong>${safeJobTitle}</strong> at
        <strong>${safeCompanyName}</strong>.
      </p>

      <p>
        After reviewing your profile, skills and qualifications,
        we are happy to inform you that your application has
        been shortlisted.
      </p>

      <p>
        Our recruitment team will contact you shortly regarding
        the next steps in the selection process.
      </p>

      <p>
        Thank you for your interest in
        <strong>${safeCompanyName}</strong>.
      </p>

      <p>
        Best regards,<br>
        <strong>${safeCompanyName}</strong><br>
        Recruitment Team
      </p>
    `,
  });
}

// Recruiter-composed email
async function sendRecruiterComposedEmail({
  email,
  subject,
  body,
  idempotencyKey,
}) {
  const text = body.trim();

  return sendEmail({
    email,
    subject: subject.trim(),
    text,
    html: `<div>${escapeHTML(text).replace(/\r?\n/g, "<br>")}</div>`,
    idempotencyKey,
  });
}

// Export all email functions
module.exports = {
  sendOtpEmail,
  sendCompanyInviteEmail,
  sendRenewalReminderEmail,
  sendSubscriptionExpiredEmail,
  sendSubscriptionRenewedEmail,
  sendCandidateShortlistedEmail,
  sendRecruiterComposedEmail,
};