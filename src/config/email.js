const nodemailer = require("nodemailer");
const { EMAIL_USER, EMAIL_PASS } = require("./env");

// Credentials come from the environment only (see .env.example).
// Timeouts keep a slow mail server from hanging an HTTP request.
let transporter = null;
const getTransporter = () => {
  if (!EMAIL_USER || !EMAIL_PASS) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: EMAIL_USER, pass: EMAIL_PASS },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }
  return transporter;
};

exports.emailConfigured = () => Boolean(EMAIL_USER && EMAIL_PASS);

exports.sendEmail = async ({ to, subject, html }) => {
  const t = getTransporter();
  if (!t) {
    throw new Error("Email is not configured (set EMAIL_USER and EMAIL_PASS)");
  }
  await t.sendMail({
    from: `"Nic Maurice Nursing Academy" <${EMAIL_USER}>`,
    to,
    subject,
    html,
  });
};
