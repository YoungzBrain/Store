const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const os = require('os');

const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'store', 'store.db');
const db = new sqlite3.Database(dbPath);

db.serialize(() => {
    console.log("Full Reset for Test...");
    db.run("DELETE FROM users");
    db.run("DELETE FROM license");
    console.log("All tables cleared successfully!");
});

db.close();
