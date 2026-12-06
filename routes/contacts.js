const express = require("express");
const { pool } = require("../config/db");
const authMiddleware = require("../middleware/authMiddleware");
const router = express.Router();

const mapContact = (row) => ({
  _id: row.id,
  id: row.id,
  user: row.user_id,
  name: row.name,
  phone: row.phone,
  relationship: row.relationship,
  email: row.email,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

router.get("/", authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT * FROM trusted_contacts WHERE user_id = ? ORDER BY created_at DESC",
      [req.userId]
    );
    return res.json({ contacts: rows.map(mapContact) });
  } catch (error) {
    console.error("Get contacts error:", error);
    return res.status(500).json({ message: "Failed to load contacts." });
  }
});

router.post("/", authMiddleware, async (req, res) => {
  try {
    const { name, phone, relationship, email } = req.body;
    if (!String(name || "").trim() || !String(phone || "").trim()) {
      return res.status(400).json({ message: "Name and phone number are required." });
    }
    const [result] = await pool.execute(
      "INSERT INTO trusted_contacts (user_id, name, phone, relationship, email) VALUES (?, ?, ?, ?, ?)",
      [req.userId, name.trim(), phone.trim(), String(relationship || "Other").trim(), String(email || "").trim().toLowerCase()]
    );
    const [rows] = await pool.execute("SELECT * FROM trusted_contacts WHERE id = ? AND user_id = ?", [result.insertId, req.userId]);
    return res.status(201).json({ message: "Trusted contact added successfully.", contact: mapContact(rows[0]) });
  } catch (error) {
    console.error("Add contact error:", error);
    return res.status(500).json({ message: "Failed to add contact." });
  }
});

router.put("/:id", authMiddleware, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { name, phone, relationship, email } = req.body;
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid contact ID." });
    if (!String(name || "").trim() || !String(phone || "").trim()) return res.status(400).json({ message: "Name and phone number are required." });

    const [result] = await pool.execute(
      "UPDATE trusted_contacts SET name = ?, phone = ?, relationship = ?, email = ? WHERE id = ? AND user_id = ?",
      [name.trim(), phone.trim(), String(relationship || "Other").trim(), String(email || "").trim().toLowerCase(), id, req.userId]
    );
    if (!result.affectedRows) return res.status(404).json({ message: "Contact not found." });
    const [rows] = await pool.execute("SELECT * FROM trusted_contacts WHERE id = ? AND user_id = ?", [id, req.userId]);
    return res.json({ message: "Contact updated successfully.", contact: mapContact(rows[0]) });
  } catch (error) {
    console.error("Update contact error:", error);
    return res.status(500).json({ message: "Failed to update contact." });
  }
});

router.delete("/:id", authMiddleware, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid contact ID." });
    const [result] = await pool.execute("DELETE FROM trusted_contacts WHERE id = ? AND user_id = ?", [id, req.userId]);
    if (!result.affectedRows) return res.status(404).json({ message: "Contact not found." });
    return res.json({ message: "Trusted contact deleted successfully." });
  } catch (error) {
    console.error("Delete contact error:", error);
    return res.status(500).json({ message: "Failed to delete contact." });
  }
});

module.exports = router;
