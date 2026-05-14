const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const os = require('os');

// Electron userData path on Windows
const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'store', 'store.db');

const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error('Error opening database:', err);
        return;
    }
    console.log('Connected to database.');

    db.run('DELETE FROM license', function(err) {
        if (err) {
            console.error('Error deleting license:', err);
        } else {
            console.log('Successfully cleared license table. Rows affected:', this.changes);
        }
        db.close();
    });
});
