const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const dbPath = path.join(__dirname, 'test_store.db');
const db = new sqlite3.Database(dbPath);

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) {
      if (err) reject(err);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

async function test() {
  console.log('--- Starting Database Test ---');
  
  try {
    // 1. Create Tables (Snippet from database.js)
    await run(`CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE)`);
    await run(`CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, category_id INTEGER, cost_price REAL, selling_price REAL, quantity INTEGER DEFAULT 0, low_stock_threshold INTEGER DEFAULT 5, is_active INTEGER DEFAULT 1)`);
    
    // 2. Insert Category
    const cat = await run('INSERT INTO categories (name) VALUES (?)', ['Boissons']);
    console.log('✔ Category inserted, ID:', cat.id);
    
    // 3. Insert Product
    const prod = await run('INSERT INTO products (name, category_id, cost_price, selling_price, quantity) VALUES (?, ?, ?, ?, ?)', 
      ['Coca Cola 50cl', cat.id, 450, 600, 24]);
    console.log('✔ Product inserted, ID:', prod.id);
    
    // 4. Fetch and Verify
    const verify = await get('SELECT p.*, c.name as category_name FROM products p JOIN categories c ON p.category_id = c.id WHERE p.id = ?', [prod.id]);
    console.log('✔ Verified Product:', verify.name, 'in', verify.category_name, '-', verify.selling_price, 'XAF');
    
    console.log('\n--- Test Successful! ---');
  } catch (err) {
    console.error('✘ Test Failed:', err.message);
  } finally {
    db.close();
  }
}

test();
