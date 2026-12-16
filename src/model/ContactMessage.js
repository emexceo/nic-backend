const mongoose = require("mongoose");

module.exports = mongoose.model(
  "ContactMessage",
  new mongoose.Schema(
    {
      name: { type: String, required: true, trim: true, maxlength: 120 },
      email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
      phone: { type: String, trim: true, maxlength: 40 },
      subject: { type: String, enum: ["admissions", "academics", "clinical", "facilities", "other"], default: "other" },
      audience: { type: String, enum: ["prospective", "current", "alumni", "parent", "employer", "other"], default: "prospective" },
      message: { type: String, required: true, trim: true, maxlength: 4000 },
      handled: { type: Boolean, default: false },
    },
    { timestamps: true },
  ),
);
