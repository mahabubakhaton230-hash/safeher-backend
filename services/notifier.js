const nodemailer = require("nodemailer");

const SEND_TIMEOUT_MS = 10000;

// -------------------------------------------------
// Helpers
// -------------------------------------------------

// 01712345678 -> +8801712345678 (DEFAULT_COUNTRY_CODE can be changed in .env)
function normalizePhone(raw = "") {
  const defaultCode = process.env.DEFAULT_COUNTRY_CODE || "+880";
  let p = String(raw).replace(/[\s\-().]/g, "");

  if (p.startsWith("+")) return p;
  if (p.startsWith("00")) return "+" + p.slice(2);
  if (p.startsWith("0")) return defaultCode + p.slice(1);
  if (/^880\d{10}$/.test(p)) return "+" + p;
  return p;
}

function mapsLink(emergency) {
  return `https://www.google.com/maps?q=${emergency.latitude},${emergency.longitude}`;
}

function buildSosMessage(user, emergency) {
  const acc =
    emergency.accuracy != null ? ` (accuracy ~${Math.round(emergency.accuracy)}m)` : "";

  return (
    `SOS ALERT from SafeHer: ${user.name} may be in danger and needs help. ` +
    `Live location: ${mapsLink(emergency)}${acc}. ` +
    `Time: ${new Date(emergency.createdAt || Date.now()).toLocaleString("en-GB", {
      timeZone: process.env.TIMEZONE || "Asia/Dhaka",
    })}. ` +
    `Please call her on ${user.phone} right away. If you cannot reach her, call 999.`
  );
}

function buildResolvedMessage(user) {
  return `SafeHer update: ${user.name} has marked her earlier SOS alert as resolved. She has reported that she is safe now.`;
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// -------------------------------------------------
// Channels
// -------------------------------------------------

let transporter = null;

function emailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function smsConfigured() {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_FROM
  );
}

function whatsappConfigured() {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_WHATSAPP_FROM
  );
}

function getTransporter() {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT) || 587;
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transporter;
}

async function sendEmail(to, subject, text) {
  await getTransporter().sendMail({
    from: process.env.MAIL_FROM || `"SafeHer Alerts" <${process.env.SMTP_USER}>`,
    to,
    subject,
    text,
  });
}

async function sendSms(to, body) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64");

  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        To: to,
        From: process.env.TWILIO_FROM,
        Body: body,
      }),
    }
  );

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.message || `SMS provider error (${res.status})`);
  }
}

async function sendWhatsApp(to, body) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64");
  const whatsappTo = `whatsapp:${normalizePhone(to)}`;
  const whatsappFrom = process.env.TWILIO_WHATSAPP_FROM.startsWith("whatsapp:")
    ? process.env.TWILIO_WHATSAPP_FROM
    : `whatsapp:${process.env.TWILIO_WHATSAPP_FROM}`;

  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        To: whatsappTo,
        From: whatsappFrom,
        Body: body,
      }),
    }
  );

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.message || `WhatsApp provider error (${res.status})`);
  }
}

// -------------------------------------------------
// Main: notify every trusted contact
// type = "sos" | "resolved"
// Returns one result row per (contact, channel). Never throws.
// -------------------------------------------------

async function notifyContacts({ user, contacts, emergency, type = "sos" }) {
  const text =
    type === "resolved" ? buildResolvedMessage(user) : buildSosMessage(user, emergency);
  const subject =
    type === "resolved"
      ? `SafeHer: ${user.name} is safe now`
      : `🚨 SOS ALERT: ${user.name} needs help`;

  const jobs = [];

  for (const c of contacts) {
    const base = { contact: c._id, name: c.name };

    if (c.phone) {
      if (smsConfigured()) {
        jobs.push(
          withTimeout(sendSms(normalizePhone(c.phone), text), SEND_TIMEOUT_MS, "SMS")
            .then(() => ({ ...base, channel: "sms", status: "sent" }))
            .catch((e) => ({ ...base, channel: "sms", status: "failed", error: e.message }))
        );
      } else {
        jobs.push(
          Promise.resolve({
            ...base,
            channel: "sms",
            status: "skipped",
            error: "SMS provider not configured",
          })
        );
      }
    }

    if (c.phone) {
      if (whatsappConfigured()) {
        jobs.push(
          withTimeout(sendWhatsApp(c.phone, text), SEND_TIMEOUT_MS, "WhatsApp")
            .then(() => ({ ...base, channel: "whatsapp", status: "sent" }))
            .catch((e) => ({ ...base, channel: "whatsapp", status: "failed", error: e.message }))
        );
      } else {
        jobs.push(
          Promise.resolve({
            ...base,
            channel: "whatsapp",
            status: "skipped",
            error: "WhatsApp provider not configured",
          })
        );
      }
    }

    if (c.email) {
      if (emailConfigured()) {
        jobs.push(
          withTimeout(sendEmail(c.email, subject, text), SEND_TIMEOUT_MS, "Email")
            .then(() => ({ ...base, channel: "email", status: "sent" }))
            .catch((e) => ({ ...base, channel: "email", status: "failed", error: e.message }))
        );
      } else {
        jobs.push(
          Promise.resolve({
            ...base,
            channel: "email",
            status: "skipped",
            error: "Email (SMTP) not configured",
          })
        );
      }
    }
  }

  const results = await Promise.all(jobs);
  return results.map((r) => ({ ...r, sentAt: new Date() }));
}

function summarize(results) {
  const sentTo = new Set(
    results.filter((r) => r.status === "sent").map((r) => String(r.contact))
  );
  return {
    contactsNotified: sentTo.size,
    sent: results.filter((r) => r.status === "sent").length,
    failed: results.filter((r) => r.status === "failed").length,
    skipped: results.filter((r) => r.status === "skipped").length,
  };
}

module.exports = {
  notifyContacts,
  summarize,
  buildSosMessage,
  normalizePhone,
  emailConfigured,
  smsConfigured,
  whatsappConfigured,
};
