
const db = require("./config/db");

async function testConnection() {
    try {
        const [rows] = await db.query("SELECT 1 AS result");

        console.log("TiDB Connected Successfully!");
        console.log(rows);

        await db.end();

    } catch (error) {
        console.log("Database Connection Failed:");
        console.log(error.message);

        await db.end();
    }
}

testConnection();
