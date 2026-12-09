
const express = require("express");
const db = require("../config/db");
const verifyToken = require("../middleware/authMiddleware");

const router = express.Router();


// Get all food requests (Admin only)
router.get("/requests", verifyToken, async (req, res) => {
    try {
        const firebase_uid = req.user.uid;

        // Verify admin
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

        if (users[0].role !== "admin") {
            return res.status(403).json({
                message: "Only admins can view all requests."
            });
        }

        // Get all requests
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

                donor.full_name AS donor_name,
                organization.full_name AS organization_name

             FROM food_requests r

             JOIN food_items f
                ON r.food_id = f.food_id

             JOIN users donor
                ON f.donor_id = donor.user_id

             JOIN users organization
                ON r.organization_id = organization.user_id

             ORDER BY r.requested_at DESC`
        );

        res.status(200).json({ requests });

    } catch (error) {
        console.error("Admin requests error:", error.message);

        res.status(500).json({
            message: "Could not retrieve food requests."
        });
    }
});


// Update a food request status (Admin only)
router.patch("/requests/:request_id/status", verifyToken, async (req, res) => {
    let connection;

    try {
        const firebase_uid = req.user.uid;
        const request_id = Number(req.params.request_id);
        const { status } = req.body;

        if (!Number.isInteger(request_id) || request_id <= 0) {
            return res.status(400).json({
                message: "Invalid request ID."
            });
        }

        const allowedStatuses = [
            "approved",
            "rejected",
            "distributed"
        ];

        if (!allowedStatuses.includes(status)) {
            return res.status(400).json({
                message: "Invalid request status."
            });
        }

        // Verify admin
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

        if (users[0].role !== "admin") {
            return res.status(403).json({
                message: "Only admins can update requests."
            });
        }

        connection = await db.getConnection();
        await connection.beginTransaction();

        // Find and lock the request
        const [requests] = await connection.execute(
            `SELECT request_id, food_id, status
             FROM food_requests
             WHERE request_id = ?
             FOR UPDATE`,
            [request_id]
        );

        if (requests.length === 0) {
            await connection.rollback();

            return res.status(404).json({
                message: "Food request not found."
            });
        }

        const request = requests[0];

        // Validate status transition
        if (
            status === "approved" &&
            request.status !== "pending"
        ) {
            await connection.rollback();

            return res.status(400).json({
                message: "Only pending requests can be approved."
            });
        }

        if (
            status === "rejected" &&
            request.status !== "pending"
        ) {
            await connection.rollback();

            return res.status(400).json({
                message: "Only pending requests can be rejected."
            });
        }

        if (
            status === "distributed" &&
            request.status !== "approved"
        ) {
            await connection.rollback();

            return res.status(400).json({
                message: "Only approved requests can be marked as distributed."
            });
        }

        // Update request status
        await connection.execute(
            `UPDATE food_requests
             SET status = ?
             WHERE request_id = ?`,
            [status, request_id]
        );

        // Update corresponding food listing
        if (status === "rejected") {
            // Make food available again unless it has expired
            await connection.execute(
                `UPDATE food_items
                 SET status = CASE
                    WHEN expiry_date < CURDATE() THEN 'expired'
                    ELSE 'available'
                 END
                 WHERE food_id = ?`,
                [request.food_id]
            );
        }

        if (status === "distributed") {
            await connection.execute(
                `UPDATE food_items
                 SET status = 'distributed'
                 WHERE food_id = ?`,
                [request.food_id]
            );
        }

        await connection.commit();

        res.status(200).json({
            message: `Food request ${status} successfully.`
        });

    } catch (error) {
        if (connection) {
            await connection.rollback();
        }

        console.error("Admin status update error:", error.message);

        res.status(500).json({
            message: "Could not update food request."
        });

    } finally {
        if (connection) {
            connection.release();
        }
    }
});


module.exports = router;
