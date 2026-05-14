const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { app } = require('electron');

const dbPath = path.join(app.getPath('userData'), 'store.db');
const db = new sqlite3.Database(dbPath);

function initializeDatabase() {
    db.serialize(() => {
        // License & Settings
        db.run(`CREATE TABLE IF NOT EXISTS license (id INTEGER PRIMARY KEY CHECK (id = 1), license_key TEXT, uuid TEXT, plan_type TEXT, expiry_date TEXT, activated_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
        db.run(`CREATE TABLE IF NOT EXISTS store_settings (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL, phone TEXT, address TEXT, language TEXT DEFAULT 'fr', theme TEXT DEFAULT 'light')`);
        db.run(`CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL, is_active INTEGER DEFAULT 1, preferred_language TEXT DEFAULT 'fr', preferred_theme TEXT DEFAULT 'light')`);

        // Inventory
        db.run(`CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL)`);
        db.run(`CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category_id INTEGER, cost_price REAL DEFAULT 0, selling_price REAL DEFAULT 0, quantity INTEGER DEFAULT 0, low_stock_threshold INTEGER DEFAULT 5, is_active INTEGER DEFAULT 1, supplier_id INTEGER)`);

        // Sales (THE MISSING PIECES)
        db.run(`CREATE TABLE IF NOT EXISTS sales (id INTEGER PRIMARY KEY AUTOINCREMENT, total_amount REAL NOT NULL, cashier_id INTEGER, sale_date DATETIME DEFAULT CURRENT_TIMESTAMP, status TEXT DEFAULT 'completed')`);
        db.run(`CREATE TABLE IF NOT EXISTS sale_items (id INTEGER PRIMARY KEY AUTOINCREMENT, sale_id INTEGER, product_id INTEGER, quantity INTEGER, unit_price REAL, subtotal REAL, FOREIGN KEY(sale_id) REFERENCES sales(id))`);

        // Suppliers & Expenses
        db.run(`CREATE TABLE IF NOT EXISTS suppliers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, contact_person TEXT, phone TEXT, email TEXT, address TEXT)`);
        db.run(`CREATE TABLE IF NOT EXISTS expenses (id INTEGER PRIMARY KEY AUTOINCREMENT, description TEXT NOT NULL, amount REAL NOT NULL, expense_date DATETIME DEFAULT CURRENT_TIMESTAMP, category TEXT)`);

        // Migrations
        db.run("ALTER TABLE license ADD COLUMN reset_nonce INTEGER DEFAULT 0", (err) => { });
        db.run("ALTER TABLE products ADD COLUMN cost_price REAL DEFAULT 0", (err) => { });
        db.run("ALTER TABLE products ADD COLUMN selling_price REAL DEFAULT 0", (err) => { });
        db.run("ALTER TABLE sales ADD COLUMN cashier_id INTEGER", (err) => { });
        db.run("ALTER TABLE sales ADD COLUMN status TEXT DEFAULT 'completed'", (err) => { });
        db.run("ALTER TABLE users ADD COLUMN preferred_language TEXT DEFAULT 'fr'", (err) => { });
        db.run("ALTER TABLE users ADD COLUMN preferred_theme TEXT DEFAULT 'light'", (err) => { });
        db.run("ALTER TABLE store_settings ADD COLUMN last_monthly_report TEXT", (err) => { });
        db.run("ALTER TABLE store_settings ADD COLUMN currency TEXT DEFAULT 'XAF'", (err) => { });
        db.run("ALTER TABLE store_settings ADD COLUMN idle_timeout TEXT DEFAULT '180000'", (err) => { });
        db.run("ALTER TABLE license ADD COLUMN max_cashiers TEXT DEFAULT 'UNL'", (err) => { });
        db.run("ALTER TABLE store_settings ADD COLUMN support_contact TEXT DEFAULT '+237 651 28 42 77'", (err) => { });
        db.run("ALTER TABLE license ADD COLUMN last_reset_key TEXT", (err) => { });

        // Ensure default records exist
        db.run("INSERT OR IGNORE INTO store_settings (id, name) VALUES (1, 'Store Manager')");
        db.run("INSERT OR IGNORE INTO license (id, reset_nonce) VALUES (1, 0)");
    });
}

const query = (sql, params = []) => new Promise((res, rej) => db.all(sql, params, (err, rows) => err ? rej(err) : res(rows)));
const get = (sql, params = []) => new Promise((res, rej) => db.get(sql, params, (err, row) => err ? rej(err) : res(row)));
const run = (sql, params = []) => new Promise((res, rej) => {
    db.run(sql, params, function (err) {
        if (err) {
            console.error("DB Run Error:", err);
            rej(err);
        } else {
            res({ id: this.lastID, changes: this.changes });
        }
    });
});

module.exports = { db, initializeDatabase, query, get, run };
