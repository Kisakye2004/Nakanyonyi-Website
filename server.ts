import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import nodemailer from "nodemailer";
import Database from "better-sqlite3";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize SQLite database
const db = new Database("nakanyonyi.db");

// Enable foreign keys
db.pragma("foreign_keys = ON");

// Setup core database schemas
db.exec(`
  CREATE TABLE IF NOT EXISTS contact_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    status TEXT DEFAULT 'unread'
  );

  CREATE TABLE IF NOT EXISTS admission_applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_name TEXT NOT NULL,
    parent_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    grade_level TEXT NOT NULL,
    previous_school TEXT,
    aggregates_score TEXT NOT NULL,
    additional_notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    status TEXT DEFAULT 'pending'
  );
`);

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // Health check endpoint
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", message: "Server is running smoothly" });
  });

  // --- PUBLIC ENDPOINTS ---

  // Post Inquiry / Contact Form
  app.post("/api/contact", async (req, res) => {
    const { name, email, subject, message } = req.body;
    
    if (!name || !email || !subject || !message) {
      return res.status(400).json({ error: "All inquiry details are required." });
    }

    try {
      // Save message in local SQLite DB database
      const stmt = db.prepare(
        "INSERT INTO contact_messages (name, email, subject, message) VALUES (?, ?, ?, ?)"
      );
      stmt.run(name, email, subject, message);
      console.log(`[Database] Inserted inquiry from ${name} (${email})`);

      // Attempt SMTP dispatch if configured
      const RECIPIENT_EMAIL = "kisakyejovia04@gmail.com";
      const smtpConfig = {
        host: process.env.SMTP_HOST || "smtp.gmail.com",
        port: parseInt(process.env.SMTP_PORT || "587"),
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      };

      if (smtpConfig.auth.user && smtpConfig.auth.pass) {
        try {
          const transporter = nodemailer.createTransport(smtpConfig);
          await transporter.sendMail({
            from: `"${name}" <${smtpConfig.auth.user}>`,
            replyTo: email,
            to: RECIPIENT_EMAIL,
            subject: `School Website Inquiry: ${subject}`,
            text: `New message from ${name} (${email}):\n\n${message}`,
            html: `<h3>New Inquiry</h3><p><strong>From:</strong> ${name}</p><p><strong>Email:</strong> ${email}</p><p><strong>Message:</strong></p><p>${message}</p>`,
          });
          console.log("[Email] Sent successfully");
        } catch (error) {
          console.error("[Email] Delivery failed:", error);
        }
      } else {
        console.warn("[Email] SMTP credentials not configured. Skipping transporter dispatch.");
      }

      res.status(200).json({ success: true });
    } catch (err) {
      console.error("Database failure on contact POST:", err);
      res.status(500).json({ error: "Server error during inquiry record persistence." });
    }
  });

  // Post Admission Application
  app.post("/api/admissions/apply", (req, res) => {
    const { 
      student_name, 
      parent_name, 
      email, 
      phone, 
      grade_level, 
      previous_school, 
      aggregates_score, 
      additional_notes 
    } = req.body;

    if (!student_name || !parent_name || !email || !phone || !aggregates_score) {
      return res.status(400).json({ error: "Missing required core application fields." });
    }

    try {
      // Insert student pre-registration records into SQLite DB
      const stmt = db.prepare(`
        INSERT INTO admission_applications (
          student_name, parent_name, email, phone, grade_level, previous_school, aggregates_score, additional_notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      
      stmt.run(
        student_name, 
        parent_name, 
        email, 
        phone, 
        grade_level, 
        previous_school || null, 
        aggregates_score, 
        additional_notes || null
      );

      console.log(`[Database] Inserted student pre-registration for: ${student_name}`);
      res.status(200).json({ success: true });
    } catch (err) {
      console.error("Database error on admissions apply POST:", err);
      res.status(500).json({ error: "Server error during student pre-registration." });
    }
  });


  // --- ADMIN PROTECTED ENDPOINTS ---

  // Admin Verification Endpoint
  app.post("/api/admin/login", (req, res) => {
    const { username, password } = req.body;

    // Standard static demo credentials verification
    if (username === "admin" && password === "password") {
      console.log(`[Admin Portal] Authenticated principal desk`);
      return res.status(200).json({ success: true, message: "Authorized Console." });
    }

    res.status(401).json({ error: "Unauthorized access. Check admin credentials." });
  });

  // Get Inquiries
  app.get("/api/admin/messages", (req, res) => {
    try {
      const msgs = db.prepare("SELECT * FROM contact_messages ORDER BY created_at DESC").all();
      res.json(msgs);
    } catch (err) {
      console.error("Failed to query inquiries:", err);
      res.status(500).json({ error: "Server query failure." });
    }
  });

  // Toggle/Update Inquiry read state
  app.patch("/api/admin/messages/:id", (req, res) => {
    const { id } = req.params;
    const { status } = req.body; // 'read' or 'unread'

    if (!status || (status !== "read" && status !== "unread")) {
      return res.status(400).json({ error: "Invalid status state value." });
    }

    try {
      const stmt = db.prepare("UPDATE contact_messages SET status = ? WHERE id = ?");
      const info = stmt.run(status, id);

      if (info.changes > 0) {
        res.json({ success: true });
      } else {
        res.status(404).json({ error: "Message id not found." });
      }
    } catch (err) {
      console.error("Failed to patch message state:", err);
      res.status(500).json({ error: "Database patch error." });
    }
  });

  // Delete message
  app.delete("/api/admin/messages/:id", (req, res) => {
    const { id } = req.params;
    try {
      const stmt = db.prepare("DELETE FROM contact_messages WHERE id = ?");
      const info = stmt.run(id);

      if (info.changes > 0) {
        res.json({ success: true });
      } else {
        res.status(404).json({ error: "Message id not found." });
      }
    } catch (err) {
      console.error("Failed to delete message:", err);
      res.status(500).json({ error: "Database error during deletion." });
    }
  });

  // Get Admission Applications
  app.get("/api/admin/applications", (req, res) => {
    try {
      const applications = db.prepare("SELECT * FROM admission_applications ORDER BY created_at DESC").all();
      res.json(applications);
    } catch (err) {
      console.error("Failed to query applications:", err);
      res.status(500).json({ error: "Server query failure." });
    }
  });

  // Toggle Application status (pending, approved, rejected)
  app.patch("/api/admin/applications/:id", (req, res) => {
    const { id } = req.params;
    const { status } = req.body;

    if (!status || (status !== "pending" && status !== "approved" && status !== "rejected")) {
      return res.status(400).json({ error: "Invalid status value parameter." });
    }

    try {
      const stmt = db.prepare("UPDATE admission_applications SET status = ? WHERE id = ?");
      const info = stmt.run(status, id);

      if (info.changes > 0) {
        res.json({ success: true });
      } else {
        res.status(404).json({ error: "Application record not found." });
      }
    } catch (err) {
      console.error("Failed to toggle application status:", err);
      res.status(500).json({ error: "Database toggle error." });
    }
  });

  // Delete application record
  app.delete("/api/admin/applications/:id", (req, res) => {
    const { id } = req.params;
    try {
      const stmt = db.prepare("DELETE FROM admission_applications WHERE id = ?");
      const info = stmt.run(id);

      if (info.changes > 0) {
        res.json({ success: true });
      } else {
        res.status(404).json({ error: "Application record not found." });
      }
    } catch (err) {
      console.error("Failed to delete application record:", err);
      res.status(500).json({ error: "Database execution failure." });
    }
  });


  // --- MIDDLEWARES & ASSETS SERVICE ---

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // Serve static files in production
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.resolve(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`>>> Nakanyonyi S.S Website Server is LIVE`);
    console.log(`>>> Local: http://localhost:${PORT}`);
    console.log(`>>> Mode: ${process.env.NODE_ENV || 'development'}`);
  });
}

startServer().catch(err => {
  console.error("Failed to start server:", err);
});
