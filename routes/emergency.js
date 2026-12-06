const express = require("express");
const { pool } = require("../config/db");
const authMiddleware = require("../middleware/authMiddleware");
const { notifyContacts, summarize, buildSosMessage, normalizePhone } = require("../services/notifier");
const router = express.Router();

function mapEmergency(row, notifications = []) {
  return {
    _id: row.id,
    id: row.id,
    user: row.user_id,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    accuracy: row.accuracy == null ? null : Number(row.accuracy),
    status: row.status,
    notifications,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function saveNotificationRows(emergencyId, results) {
  for (const item of results) {
    await pool.execute(
      `INSERT INTO emergency_notifications
       (emergency_id, contact_id, contact_name, channel, status, error, provider_response, sent_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [emergencyId, item.contact || null, item.name || "", item.channel, item.status,
       item.error || null, item.providerResponse ? JSON.stringify(item.providerResponse) : null,
       item.sentAt || new Date()]
    );
  }
}

router.post("/sos", authMiddleware, async (req, res) => {
  try {
    const latitude = Number(req.body.latitude);
    const longitude = Number(req.body.longitude);
    const accuracy = req.body.accuracy == null ? null : Number(req.body.accuracy);

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      return res.status(400).json({ message: "Valid GPS coordinates are required" });
    }

    const [insert] = await pool.execute(
      "INSERT INTO emergencies (user_id, latitude, longitude, accuracy) VALUES (?, ?, ?, ?)",
      [req.userId, latitude, longitude, Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null]
    );
    const emergencyId = insert.insertId;
    const [userRows] = await pool.execute("SELECT id, name, phone FROM users WHERE id = ? LIMIT 1", [req.userId]);
    const [contactRows] = await pool.execute("SELECT * FROM trusted_contacts WHERE user_id = ? ORDER BY created_at ASC", [req.userId]);
    const user = userRows[0];
    const contacts = contactRows.map(c => ({ ...c, _id: c.id }));

    let results = [];
    let share = null;
    if (user) {
      const emergencyForMessage = { latitude, longitude, accuracy, createdAt: new Date() };
      share = {
        message: buildSosMessage(user, emergencyForMessage),
        contacts: contacts.map(c => ({ name: c.name, phone: normalizePhone(c.phone) })),
      };
      if (contacts.length) {
        results = await notifyContacts({ user, contacts, emergency: emergencyForMessage, type: "sos" });
        try {
          await saveNotificationRows(emergencyId, results);
        } catch (logError) {
          console.error("SOS notification log could not be saved:", logError);
        }
      }
    }

    const [emRows] = await pool.execute("SELECT * FROM emergencies WHERE id = ?", [emergencyId]);
    return res.status(201).json({
      message: "Emergency SOS created successfully",
      emergency: mapEmergency(emRows[0], results),
      notifications: { contactsTotal: contacts.length, ...summarize(results) },
      share,
    });
  } catch (error) {
    console.error("SOS creation error:", error);
    return res.status(500).json({ message: "Failed to create emergency alert" });
  }
});

router.get("/history", authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.execute("SELECT * FROM emergencies WHERE user_id = ? ORDER BY created_at DESC", [req.userId]);
    const emergencies = [];
    for (const row of rows) {
      const [notifications] = await pool.execute(
        "SELECT id, contact_id AS contact, contact_name AS name, channel, status, error, sent_at AS sentAt FROM emergency_notifications WHERE emergency_id = ? ORDER BY sent_at ASC",
        [row.id]
      );
      emergencies.push(mapEmergency(row, notifications));
    }
    return res.json({ message: "Emergency history retrieved", emergencies });
  } catch (error) {
    console.error("Emergency history error:", error);
    return res.status(500).json({ message: "Failed to retrieve emergency history" });
  }
});

router.patch("/:id/resolve", authMiddleware, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid emergency ID" });

    const [rows] = await pool.execute("SELECT * FROM emergencies WHERE id = ? AND user_id = ? LIMIT 1", [id, req.userId]);
    const emergency = rows[0];
    if (!emergency) return res.status(404).json({ message: "Emergency record not found" });
    if (emergency.status === "resolved") return res.status(400).json({ message: "Emergency is already resolved" });

    await pool.execute("UPDATE emergencies SET status = 'resolved', resolved_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND user_id = ?", [id, req.userId]);

    // Resolve alert is sent to contacts; notification failures do not undo the resolved SOS.
    try {
      const [userRows] = await pool.execute("SELECT id, name, phone FROM users WHERE id = ? LIMIT 1", [req.userId]);
      const [contactRows] = await pool.execute("SELECT * FROM trusted_contacts WHERE user_id = ?", [req.userId]);
      if (userRows[0] && contactRows.length) {
        const results = await notifyContacts({ user: userRows[0], contacts: contactRows.map(c => ({ ...c, _id: c.id })), emergency, type: "resolved" });
        await saveNotificationRows(id, results);
      }
    } catch (notifyError) {
      console.error("Resolve notification error:", notifyError);
    }

    const [updatedRows] = await pool.execute("SELECT * FROM emergencies WHERE id = ?", [id]);
    return res.json({ message: "Emergency resolved successfully", emergency: mapEmergency(updatedRows[0]) });
  } catch (error) {
    console.error("SOS resolve error:", error);
    return res.status(500).json({ message: "Failed to resolve emergency" });
  }
});

module.exports = router;
