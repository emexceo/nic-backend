const mongoose = require("mongoose");

const courseSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },

    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },

    lecturer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Staff",
      required: true,
      index: true,
    },

    department: {
      type: String,
      required: true,
      trim: true,
    },

    level: {
      type: Number,
      required: true,
    },

    semester: {
      type: String,
      required: true,
      enum: ["First", "Second", "Summer"],
    },

    capacity: {
      type: Number,
      required: true,
      default: 100,
      min: [1, "Capacity must be at least 1"],
    },

    units: {
      type: Number,
      required: true,
      min: [1, "Credits must be at least 1"],
    },

    // Weekly timetable slots, edited by the lecturer or the registrar
    schedule: [
      {
        _id: false,
        day: { type: String, enum: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] },
        start: String, // HH:MM
        end: String,
        room: { type: String, trim: true, maxlength: 60 },
        type: { type: String, enum: ["Lecture", "Lab", "Clinical", "Tutorial"], default: "Lecture" },
      },
    ],

    enrolledCount: {
      type: Number,
      default: 0,
      min: 0,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
    },
  },
  { timestamps: true }
);


// Optional: Prevent over-enrollment at DB level (extra safety)
courseSchema.methods.isFull = function () {
  return this.enrolledCount >= this.capacity;
};

module.exports = mongoose.model("Course", courseSchema);