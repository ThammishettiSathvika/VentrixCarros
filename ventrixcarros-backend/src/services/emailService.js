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

async function sendEmail({ email, subject, text, html }) {
  const { apiKey, from } = getResendConfig();

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject,
      text,
      html,
    }),
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      result.message || `Resend email request failed (${response.status}).`
    );
  }
}

async function sendOtpEmail(email, code) {
  await sendEmail({
    email,
    subject: "Your VentrixCarros verification code",
    text: `Your verification code is ${code}. It expires in 1 minute.`,
    html: `
      <p>Your VentrixCarros verification code is:</p>
      <p style="font-size:24px;font-weight:bold;letter-spacing:4px">${escapeHTML(code)}</p>
      <p>This code expires in 1 minute.</p>
    `,
  });
}

async function sendCompanyInviteEmail(email, companyName, code) {
  const safeCompanyName = escapeHTML(companyName);
  const safeEmail = escapeHTML(email);
  const safeCode = escapeHTML(code);

  await sendEmail({
    email,
    subject: `Invitation to join ${companyName} on VentrixCarros`,
    text:
      `${companyName} invited you to join its VentrixCarros team.\n\n` +
      `If you do not have a VentrixCarros account, open the signup page, ` +
      `use this email address (${email}), enter the invitation code, and ` +
      `leave the company name blank. The code is ${code} and expires in 24 hours.\n\n` +
      `If you already have a recruiter account that is not linked to a company, ` +
      `sign in, open Company Profile, and choose Accept invitation.`,
    html: `
      <p><strong>${safeCompanyName}</strong> invited you to join its VentrixCarros team.</p>
      <p>If you do not have a VentrixCarros account, open the signup page, use this email address (<strong>${safeEmail}</strong>), enter the invitation code, and leave the company name blank.</p>
      <p>Your invitation code is:</p>
      <p style="font-size:24px;font-weight:bold;letter-spacing:4px">${safeCode}</p>
      <p>The code expires in 24 hours.</p>
      <p>If you already have a recruiter account that is not linked to a company, sign in, open Company Profile, and choose <strong>Accept invitation</strong>.</p>
    `,
  });
}

async function sendRenewalReminderEmail(email, companyName, planName, expiryDate) {
  const safeCompanyName = escapeHTML(companyName);
  const safePlanName = escapeHTML(planName);
  const safeExpiryDate = escapeHTML(expiryDate);

  await sendEmail({
    email,
    subject: "Your VentrixCarros subscription expires in 3 days",
    text:
      `Hello ${companyName},\n\n` +
      `Your ${planName} subscription will expire on ${expiryDate}.\n` +
      `Please renew before the expiry date to continue using VentrixCarros services.\n\n` +
      `Log in to your VentrixCarros account and visit the Subscription page to renew.\n\n` +
      `Thank you,\nVentrixCarros Team`,
    html: `
      <p>Hello <strong>${safeCompanyName}</strong>,</p>
      <p>Your <strong>${safePlanName}</strong> subscription will expire in 3 days.</p>
      <p>Expiry date: <strong>${safeExpiryDate}</strong></p>
      <p>Please renew before the expiry date to continue using VentrixCarros services.</p>
      <p>Log in to your VentrixCarros account and visit the Subscription page to renew.</p>
      <p>Thank you,<br>VentrixCarros Team</p>
    `,
  });
}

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
    subject: `Congratulations! You Have Been Shortlisted – ${companyName}`,
    text:
      `Dear ${candidateName},\n\n` +
      `Congratulations!\n\n` +
      `We are pleased to inform you that you have been shortlisted for the position of ${jobTitle} at ${companyName}.\n\n` +
      `After reviewing your profile, skills and qualifications, we are happy to inform you that your application has been shortlisted.\n\n` +
      `Our recruitment team will contact you shortly regarding the next steps in the selection process.\n\n` +
      `Thank you for your interest in ${companyName}.\n\n` +
      `Best regards,\n${companyName}\nRecruitment Team`,
    html: `
      <p>Dear <strong>${safeCandidateName}</strong>,</p>
      <p><strong>Congratulations!</strong></p>
      <p>We are pleased to inform you that you have been shortlisted for the position of <strong>${safeJobTitle}</strong> at <strong>${safeCompanyName}</strong>.</p>
      <p>After reviewing your profile, skills and qualifications, we are happy to inform you that your application has been shortlisted.</p>
      <p>Our recruitment team will contact you shortly regarding the next steps in the selection process.</p>
      <p>Thank you for your interest in <strong>${safeCompanyName}</strong>.</p>
      <p>Best regards,<br><strong>${safeCompanyName}</strong><br>Recruitment Team</p>
    `,
  });
}

module.exports = {
  sendOtpEmail,
  sendCompanyInviteEmail,
  sendRenewalReminderEmail,
  sendCandidateShortlistedEmail,
};