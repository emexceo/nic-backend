const ContactMessage = require("../model/ContactMessage");
const { sendEmail, emailConfigured } = require("../config/email");
const { EMAIL_USER } = require("../config/env");
const { escapeHtml, str, normEmail, isEmail } = require("../utils/helpers");

const SUBJECTS = ["admissions", "academics", "clinical", "facilities", "other"];
const AUDIENCES = ["prospective", "current", "alumni", "parent", "employer", "other"];

// Public: "Contact us" form on the About page
exports.submit = async (req, res) => {
  const b = req.body || {};
  const name = str(b.name, 120);
  const email = normEmail(b.email);
  const message = str(b.message, 4000);
  if (!name || !message) return res.status(400).json({ message: "Name and message are required." });
  if (!isEmail(email)) return res.status(400).json({ message: "Enter a valid email address." });
  if (message.length < 10) return res.status(400).json({ message: "Please write a little more in your message." });

  const doc = await ContactMessage.create({
    name,
    email,
    phone: str(b.phone, 40),
    subject: SUBJECTS.includes(b.subject) ? b.subject : "other",
    audience: AUDIENCES.includes(b.studentType) ? b.studentType : "other",
    message,
  });

  // The message is already saved; email is a best-effort notification.
  if (emailConfigured()) {
    sendEmail({
      to: EMAIL_USER,
      subject: `[Website enquiry] ${doc.subject}: ${name}`,
      html: `<p><b>${escapeHtml(name)}</b> (${escapeHtml(email)}${doc.phone ? ", " + escapeHtml(doc.phone) : ""})</p>
             <p>Subject: ${escapeHtml(doc.subject)} &middot; ${escapeHtml(doc.audience)}</p>
             <p style="white-space:pre-wrap">${escapeHtml(message)}</p>`,
    }).catch((e) => console.warn("Contact notification email failed:", e.message));
  }
  res.status(201).json({ success: true, message: "Thank you. We have received your message and will reply by email." });
};

// Staff: read and mark enquiries
exports.list = async (req, res) => {
  const filter = req.query.handled === "false" ? { handled: false } : {};
  const messages = await ContactMessage.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  res.json({ success: true, messages });
};

exports.markHandled = async (req, res) => {
  const r = await ContactMessage.updateOne({ _id: req.params.id }, { $set: { handled: req.body.handled !== false } });
  if (!r.matchedCount) return res.status(404).json({ message: "Message not found" });
  res.json({ success: true });
};
