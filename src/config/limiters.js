const rateLimit = require("express-rate-limit");

const make = (windowMs, limit, message) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { message },
  });

// Brute-force protection on all login endpoints
exports.loginLimiter = make(
  15 * 60 * 1000,
  20,
  "Too many login attempts. Please try again in a few minutes.",
);

// Public application form (sends email, so protect it from abuse)
exports.applyLimiter = make(
  60 * 60 * 1000,
  10,
  "Too many applications from this connection. Please try again later.",
);

// Public contact form (sends email)
exports.contactLimiter = make(
  60 * 60 * 1000,
  8,
  "Too many messages from this connection. Please try again later.",
);

// Everything else
exports.apiLimiter = make(
  60 * 1000,
  300,
  "Too many requests. Please slow down.",
);
