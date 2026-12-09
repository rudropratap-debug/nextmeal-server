
const express = require("express");
const db = require("../config/db");
const verifyToken = require("../middleware/authMiddleware");

const router = express.Router();

// Register user profile
router.post("/register", verifyToken, async (req, res) => {
    try {
        const { full_name, role } = req.body;

        const firebase_uid = req.user.uid;
        const email = req.user.email;

        // Validate registration data
        if (!full_name || !role || !email) {
            return res.status(400).json({
                message: "Name, email and role are required"
            });
        }

        // Public registration cannot create admin accounts
        if (!["donor", "organization"].includes(role)) {
            return res.status(400).json({
                message: "Invalid registration role"
            });
        }

        // Save user in MySQL
        await db.execute(
            `INSERT INTO users (firebase_uid, full_name, email, role)
             VALUES (?, ?, ?, ?)`,
            [firebase_uid, full_name.trim(), email, role]
        );

        res.status(201).json({
            message: "Registration successful",
            user: {
                firebase_uid,
                full_name: full_name.trim(),
                email,
                role
            }
        });

    } catch (error) {
        console.error("Registration error:", error.message);

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                message: "User profile already exists"
            });
        }

        res.status(500).json({
            message: "Server error during registration"
        });
    }
});



// Get logged-in user's profile
router.get("/me", verifyToken, async (req, res) => {
    try {
        const firebase_uid = req.user.uid;

        const [rows] = await db.execute(
            `SELECT user_id, full_name, email, role
             FROM users
             WHERE firebase_uid = ?`,
            [firebase_uid]
        );

        if (rows.length === 0) {
            return res.status(404).json({
                message: "User profile not found"
            });
        }

        res.status(200).json({
            user: rows[0]
        });

    } catch (error) {
        console.error("Profile error:", error.message);

        res.status(500).json({
            message: "Could not retrieve user profile"
        });
    }
});


module.exports = router;
