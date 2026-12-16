const mongoose = require("mongoose");

const studentSchema = new mongoose.Schema(
  {
    studentId: {
      type: String,
      unique: true,
      required: true,
      trim: true,
    },
    firstName: { type: String, trim: true },
    lastName: { type: String, trim: true },
    email: {
      type: String,
      unique: true,
      lowercase: true,
      trim: true,
    },
    // never returned by queries unless explicitly selected
    password: {
      type: String,
      required: true,
      select: false,
    },
    program: String,
    department: { type: String, default: "Nursing", trim: true },
    level: { type: String, default: "100" },
    status: {
      type: String,
      enum: ["active", "inactive"],
      default: "active",
    },
    passwordChangedAt: { type: Date },
    mustChangePassword: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Student", studentSchema);
