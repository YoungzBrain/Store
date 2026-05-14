const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const os = require('os');

const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'store', 'store.db');
const db = new sqlite3.Database(dbPath);

db.serialize(() => {
    console.log("Cleaning up users for testing...");
    db.run("DELETE FROM users", (err) => {
        if (err) console.error("Error clearing users:", err);
        else console.log("Users table cleared successfully!");
    });
});

db.close();
