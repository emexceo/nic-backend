const mongoose = require("mongoose");

const enrollmentSchema = new mongoose.Schema(
  {
    // studentId (e.g. PKQ-2025-1234), not an ObjectId
    student: { type: String, required: true, index: true },

    // Course _id, kept as a string for compatibility with existing data
    course: { type: String, required: true },

    // "enrolled" is the legacy name for "approved"
    status: {
      type: String,
      enum: ["pending", "approved", "enrolled", "rejected", "dropped"],
      default: "approved",
    },

    // Denormalised for fast listing
    code: String,
    name: String,
    lecturer: String,
    task: { type: Number, default: 0 },
    live: Boolean,
    grade: { type: String, default: "In Progress" },
    progress: { type: Number, default: 0 }, // percentage
  },
  { timestamps: true },
);

// One registration per student per course
enrollmentSchema.index({ student: 1, course: 1 }, { unique: true });
enrollmentSchema.index({ course: 1, status: 1 });

module.exports = mongoose.model("Enrollment", enrollmentSchema);
