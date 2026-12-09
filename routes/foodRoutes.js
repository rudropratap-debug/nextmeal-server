
const express = require("express");
const db = require("../config/db");
const verifyToken = require("../middleware/authMiddleware");

const router = express.Router();


// Mark expired available food as expired
async function updateExpiredFood() {
    await db.execute(
        `UPDATE food_items
         SET status = 'expired'
         WHERE status = 'available'
         AND expiry_date < CURDATE()`
    );
}


// Get all food listings of the logged-in donor
router.get("/my-listings", verifyToken, async (req, res) => {
    try {
        await updateExpiredFood();

        const firebase_uid = req.user.uid;

        const [users] = await db.execute(
            `SELECT user_id, role
             FROM users
             WHERE firebase_uid = ?`,
            [firebase_uid]
        );

        if (users.length === 0) {
            return res.status(404).json({
                message: "User profile not found."
            });
        }

        if (users[0].role !== "donor") {
            return res.status(403).json({
                message: "Only donors can view these listings."
            });
        }

        const donor_id = users[0].user_id;

        const [listings] = await db.execute(
            `SELECT
                food_id,
                food_name,
                category,
                quantity,
                unit,
                expiry_date,
                description,
                status,
                created_at
             FROM food_items
             WHERE donor_id = ?
             ORDER BY created_at DESC`,
            [donor_id]
        );

        res.status(200).json({ listings });

    } catch (error) {
        console.error("Fetch food listings error:", error.message);

        res.status(500).json({
            message: "Could not retrieve food listings."
        });
    }
});


// Get all available food for organizations
router.get("/available", verifyToken, async (req, res) => {
    try {
        await updateExpiredFood();

        const firebase_uid = req.user.uid;

        const [users] = await db.execute(
            `SELECT user_id, role
             FROM users
             WHERE firebase_uid = ?`,
            [firebase_uid]
        );

        if (users.length === 0) {
            return res.status(404).json({
                message: "User profile not found."
            });
        }

        if (users[0].role !== "organization") {
            return res.status(403).json({
                message: "Only organizations can browse available food."
            });
        }

        const [listings] = await db.execute(
            `SELECT
                f.food_id,
                f.food_name,
                f.category,
                f.quantity,
                f.unit,
                f.expiry_date,
                f.description,
                f.created_at,
                u.full_name AS donor_name
             FROM food_items f
             JOIN users u ON f.donor_id = u.user_id
             WHERE f.status = 'available'
             AND f.expiry_date >= CURDATE()
             ORDER BY f.created_at DESC`
        );

        res.status(200).json({ listings });

    } catch (error) {
        console.error("Available food error:", error.message);

        res.status(500).json({
            message: "Could not retrieve available food."
        });
    }
});


// Add a new food listing
router.post("/", verifyToken, async (req, res) => {
    try {
        const {
            food_name,
            category,
            quantity,
            unit,
            expiry_date,
            description
        } = req.body;

        const firebase_uid = req.user.uid;

        if (
            !food_name ||
            !category ||
            !quantity ||
            !unit ||
            !expiry_date
        ) {
            return res.status(400).json({
                message: "Please provide all required food details."
            });
        }

        if (!Number.isFinite(Number(quantity)) || Number(quantity) <= 0) {
            return res.status(400).json({
                message: "Quantity must be greater than zero."
            });
        }

        const [users] = await db.execute(
            `SELECT user_id, role
             FROM users
             WHERE firebase_uid = ?`,
            [firebase_uid]
        );

        if (users.length === 0) {
            return res.status(404).json({
                message: "User profile not found."
            });
        }

        if (users[0].role !== "donor") {
            return res.status(403).json({
                message: "Only donors can add food listings."
            });
        }

        const donor_id = users[0].user_id;

        const [result] = await db.execute(
            `INSERT INTO food_items
            (donor_id, food_name, category, quantity, unit, expiry_date, description)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
                donor_id,
                food_name.trim(),
                category,
                Number(quantity),
                unit,
                expiry_date,
                description || null
            ]
        );

        res.status(201).json({
            message: "Food listing added successfully.",
            food_id: result.insertId
        });

    } catch (error) {
        console.error("Add food error:", error.message);

        res.status(500).json({
            message: "Could not add food listing."
        });
    }
});


// Submit a food request from an organization
router.post("/:food_id/request", verifyToken, async (req, res) => {
    let connection;

    try {
        const firebase_uid = req.user.uid;
        const food_id = Number(req.params.food_id);

        if (!Number.isInteger(food_id) || food_id <= 0) {
            return res.status(400).json({
                message: "Invalid food listing."
            });
        }

        const [users] = await db.execute(
            `SELECT user_id, role
             FROM users
             WHERE firebase_uid = ?`,
            [firebase_uid]
        );

        if (users.length === 0) {
            return res.status(404).json({
                message: "User profile not found."
            });
        }

        if (users[0].role !== "organization") {
            return res.status(403).json({
                message: "Only organizations can request food."
            });
        }

        const organization_id = users[0].user_id;

        connection = await db.getConnection();
        await connection.beginTransaction();

        // Mark this item expired if its expiry date has passed
        await connection.execute(
            `UPDATE food_items
             SET status = 'expired'
             WHERE food_id = ?
             AND status = 'available'
             AND expiry_date < CURDATE()`,
            [food_id]
        );

        const [foods] = await connection.execute(
            `SELECT food_id
             FROM food_items
             WHERE food_id = ?
             AND status = 'available'
             AND expiry_date >= CURDATE()
             FOR UPDATE`,
            [food_id]
        );

        if (foods.length === 0) {
            await connection.rollback();

            return res.status(400).json({
                message: "This food is no longer available or has expired."
            });
        }

        await connection.execute(
            `INSERT INTO food_requests
             (food_id, organization_id)
             VALUES (?, ?)`,
            [food_id, organization_id]
        );

        await connection.execute(
            `UPDATE food_items
             SET status = 'requested'
             WHERE food_id = ?`,
            [food_id]
        );

        await connection.commit();

        res.status(201).json({
            message: "Food request submitted successfully."
        });

    } catch (error) {
        if (connection) {
            await connection.rollback();
        }

        console.error("Food request error:", error.message);

        res.status(500).json({
            message: "Could not submit food request."
        });

    } finally {
        if (connection) {
            connection.release();
        }
    }
});


// Get all requests of the logged-in organization
router.get("/my-requests", verifyToken, async (req, res) => {
    try {
        const firebase_uid = req.user.uid;

        const [users] = await db.execute(
            `SELECT user_id, role
             FROM users
             WHERE firebase_uid = ?`,
            [firebase_uid]
        );

        if (users.length === 0) {
            return res.status(404).json({
                message: "User profile not found."
            });
        }

        if (users[0].role !== "organization") {
            return res.status(403).json({
                message: "Only organizations can view their requests."
            });
        }

        const organization_id = users[0].user_id;

        const [requests] = await db.execute(
            `SELECT
                r.request_id,
                r.food_id,
                r.status,
                r.requested_at,
                f.food_name,
                f.category,
                f.quantity,
                f.unit,
                f.expiry_date,
                u.full_name AS donor_name
             FROM food_requests r
             JOIN food_items f ON r.food_id = f.food_id
             JOIN users u ON f.donor_id = u.user_id
             WHERE r.organization_id = ?
             ORDER BY r.requested_at DESC`,
            [organization_id]
        );

        res.status(200).json({ requests });

    } catch (error) {
        console.error("Fetch organization requests error:", error.message);

        res.status(500).json({
            message: "Could not retrieve your food requests."
        });
    }
});


module.exports = router;
