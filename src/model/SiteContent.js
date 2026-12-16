const mongoose = require("mongoose");

// One document per content block (contact details, programs, tuition...).
// The public website reads them through GET /site.
module.exports = mongoose.model(
  "SiteContent",
  new mongoose.Schema(
    {
      key: { type: String, required: true, unique: true, index: true },
      data: { type: mongoose.Schema.Types.Mixed, required: true },
      updatedBy: String,
    },
    { timestamps: true, minimize: false },
  ),
);
