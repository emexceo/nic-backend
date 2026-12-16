// Test double for the database used by reset-script.test.js
const fs = require("fs");
const mongoose = require("mongoose");
const Admin = require("../src/model/Admin");
const db = [
  { _id: 1, adminId: "ADM-SUPER", fullName: "Root", email: "root@x.co", role: "SuperAdmin", status: "Active", password: "super-hash" },
  { _id: 2, adminId: "ADM2", fullName: "Ada", email: "a@x.co", role: "AdmissionOfficer", status: "Active", password: "old" },
  { _id: 3, adminId: "ADM3", fullName: "Bo", email: "b@x.co", role: "HROfficer", status: "Suspended", password: "old" },
  { _id: 4, adminId: "ADM4", fullName: "Cy", email: "c@x.co", role: "RegistrarOfficer", status: "Active", password: "old" },
];
const match = (a, f) => !f.role || (f.role.$ne ? a.role !== f.role.$ne : a.role === f.role);
mongoose.connect = async () => {};
mongoose.disconnect = async () => {
  if (process.env.STUB_DUMP) fs.writeFileSync(process.env.STUB_DUMP, JSON.stringify(db));
};
Admin.find = (f) => ({ select: () => ({ lean: async () => db.filter((a) => match(a, f)).map((a) => ({ ...a })) }) });
Admin.bulkWrite = async (ops) => {
  for (const { updateOne: { filter, update } } of ops) {
    const row = db.find((a) => a._id === filter._id);
    if (row && match(row, filter)) Object.assign(row, update.$set);
  }
};
