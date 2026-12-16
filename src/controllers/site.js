const SiteContent = require("../model/SiteContent");
const seed = require("../data/siteSeed.json");

const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });

// Content blocks the website may read and a SuperAdmin may edit.
const defaults = () => ({
  ...seed,
  // Real contact details come from the owner; start empty rather than invent them.
  // Details already published on the existing website footer.
  contact: {
    address: ["#1 Farm Road, Mbawa Avenue, Amamong, Okobo, Akwa Ibom State, Nigeria."],
    phones: ["+234 802 311 3691", "+234 815 114 4603", "+234 906 552 6881"],
    emails: ["nicmauricecollege@gmail.com"],
    hours: [],
  },
  social: [], // [{ name: "Facebook", url: "https://..." }] set by the SuperAdmin
  footer: {
    tagline: "Empowering the new generation of scholars across the globe",
    accreditation: "",
    rcNumber: "1449965",
  },
});
const KEYS = Object.keys(defaults());
const MAX_BYTES = 200 * 1024;
const SOCIAL = ["Facebook", "Twitter", "LinkedIn", "Instagram", "YouTube"];

// Inserts any block that does not exist yet. Existing (edited) blocks are never touched.
exports.ensureSiteContent = async () => {
  try {
    const have = new Set((await SiteContent.find().select("key").lean()).map((d) => d.key));
    const d = defaults();
    const missing = KEYS.filter((k) => !have.has(k)).map((k) => ({ key: k, data: d[k] }));
    if (missing.length) await SiteContent.insertMany(missing, { ordered: false }).catch(() => {});
  } catch (e) {
    console.error("Could not seed site content:", e.message);
  }
};

exports.getSite = async (req, res) => {
  const docs = await SiteContent.find().select("key data updatedAt").lean();
  const content = {};
  for (const d of docs) content[d.key] = d.data;
  res.set("Cache-Control", "public, max-age=60");
  res.json({ success: true, content });
};

const isUrl = (u) => /^https?:\/\/[^\s]+$/i.test(u);
const strList = (v, what) => {
  if (!Array.isArray(v) || v.length > 10 || v.some((s) => typeof s !== "string" || s.length > 200))
    throw fail(400, `${what} must be a list of up to 10 short lines`);
  return v.map((s) => s.trim()).filter(Boolean);
};

// Block-specific checks; everything else only has to be plain JSON of sensible size.
const validate = (key, data) => {
  if (key === "contact") {
    if (!data || typeof data !== "object" || Array.isArray(data)) throw fail(400, "contact must be an object");
    return {
      address: strList(data.address || [], "Address"),
      phones: strList(data.phones || [], "Phones"),
      emails: strList(data.emails || [], "Emails"),
      hours: strList(data.hours || [], "Hours"),
    };
  }
  if (key === "social") {
    if (!Array.isArray(data) || data.length > 10) throw fail(400, "social must be a list");
    return data.map((s) => {
      if (!SOCIAL.includes(s?.name) || !isUrl(String(s?.url || ""))) {
        throw fail(400, `Each social link needs a name (${SOCIAL.join(", ")}) and an http(s) URL`);
      }
      return { name: s.name, url: s.url };
    });
  }
  if (key === "footer") {
    if (!data || typeof data !== "object" || Array.isArray(data)) throw fail(400, "footer must be an object");
    return {
      tagline: String(data.tagline || "").slice(0, 200),
      accreditation: String(data.accreditation || "").slice(0, 300),
      rcNumber: String(data.rcNumber || "").slice(0, 40),
    };
  }
  if (typeof data !== "object" || data === null) throw fail(400, "Content must be a list or an object");
  return data;
};

// SuperAdmin only
exports.updateSite = async (req, res) => {
  const { key } = req.params;
  if (!KEYS.includes(key)) throw fail(404, "Unknown content block");
  let data;
  try {
    data = validate(key, req.body.data);
  } catch (e) {
    if (e.expose) throw e;
    throw fail(400, "Invalid content");
  }
  if (Buffer.byteLength(JSON.stringify(data)) > MAX_BYTES) throw fail(413, "That content is too large");
  const doc = await SiteContent.findOneAndUpdate(
    { key },
    { $set: { data, updatedBy: String(req.user.id) } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
  res.json({ success: true, key, data: doc.data });
};

exports.SITE_KEYS = KEYS;
