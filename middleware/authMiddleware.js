const jwt = require("jsonwebtoken");

const authMiddleware = (req, res, next) => {
  try {
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) return res.status(401).json({ message: "Authentication required" });
    if (!process.env.JWT_SECRET) return res.status(500).json({ message: "JWT configuration missing" });
    const decoded = jwt.verify(header.slice(7), process.env.JWT_SECRET);
    const userId = Number(decoded.userId);
    if (!Number.isSafeInteger(userId) || userId <= 0) return res.status(401).json({ message: "Invalid or expired token" });
    req.userId = userId;
    return next();
  } catch (error) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
};

module.exports = authMiddleware;
