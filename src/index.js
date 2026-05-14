const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { initializeDatabase, db, query, get, run } = require('./database');
const { machineIdSync } = require('node-machine-id');

// Helper: Hash Password
function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (require('electron-squirrel-startup')) {
  app.quit();
}

// Single Instance Lock
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

let mainWindow;
let lastSystemTime = Date.now();

const createWindow = () => {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 768,
    title: 'Store Manager',
    backgroundColor: '#f8fafc',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // Handle second instance
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
};

// --- IPC Handlers ---

// Localization
ipcMain.handle('get-locale', async (event, lang) => {
  const localePath = path.join(__dirname, 'locales', `${lang}.json`);
  try {
    const data = fs.readFileSync(localePath, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    console.error('Error loading locale:', error);
    return null;
  }
});

// App Settings (Language/Theme)
ipcMain.handle('get-settings', async () => {
  try {
    const settings = await get('SELECT * FROM store_settings WHERE id = 1');
    return settings || { language: 'fr', theme: 'light' };
  } catch (error) {
    return { language: 'fr', theme: 'light' };
  }
});

ipcMain.on('save-setting', async (event, { key, value }) => {
  await run(`UPDATE store_settings SET ${key} = ? WHERE id = 1`, [value]);
});

// Licensing & Setup
ipcMain.handle('get-machine-id', () => {
  return machineIdSync();
});

ipcMain.handle('check-app-status', async () => {
  const license = await get('SELECT * FROM license WHERE id = 1');
  const masterUser = await get('SELECT * FROM users WHERE role = "master"');
  
  return {
    isActivated: !!license,
    hasMaster: !!masterUser,
    machineId: machineIdSync()
  };
});

const SECRET = "SM-2026-YOUNGZBRAIN-SECRET-X9K2";
const DURATION_CODES = ["2W", "1M", "2M", "3M", "6M", "1Y", "PERM"];


function generateKey(machineId, durationCode = "PERM") {
    const mid = machineId.trim().toLowerCase().replace(/-/g, "").replace(/ /g, "");
    const data = `${mid}:${durationCode}`;
    const hmac = crypto.createHmac('sha256', SECRET);
    hmac.update(data);
    const raw = hmac.digest('hex').toUpperCase();
    
    // Group into 5x5 (Matches Python output)
    let grouped = [];
    for (let i = 0; i < 25; i += 5) {
        grouped.push(raw.substring(i, i + 5));
    }
    return grouped.join("-");
}

function verifyKey(machineId, key) {
    key = key.trim().toUpperCase();
    for (const code of DURATION_CODES) {
        if (crypto.timingSafeEqual(Buffer.from(generateKey(machineId, code)), Buffer.from(key))) {
            return code;
        }
    }
    return null;
}

ipcMain.handle('activate-license', async (event, { key, uuid }) => {
  const planCode = verifyKey(uuid, key);
  
  if (!planCode) {
    return { success: false, error: 'Clé de licence invalide pour cette machine' };
  }
  
  try {
    const expiryDate = planCode === 'PERM' ? '2099-12-31' : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]; // Simplified for now
    await run('INSERT INTO license (id, license_key, uuid, plan_type, expiry_date) VALUES (1, ?, ?, ?, ?)', 
      [key, uuid, planCode, expiryDate]);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});


ipcMain.handle('setup-app', async (event, { storeName, username, password }) => {
  try {
    await run('UPDATE store_settings SET name = ? WHERE id = 1', [storeName]);
    const hashed = hashPassword(password);
    await run('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)', [username, hashed, 'master']);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Authentication
ipcMain.handle('login', async (event, { password }) => {
  const hashed = hashPassword(password);
  // Match either the plain code (new cashiers) or the security hash (original master)
  const user = await get('SELECT * FROM users WHERE (password_hash = ? OR password_hash = ?) AND is_active = 1', [password, hashed]);
  
  if (user) return { success: true, user };
  return { success: false, error: 'Mot de passe incorrect' };
});

// --- Users & Team Management ---
ipcMain.handle('get-users', async () => {
  return await query('SELECT id, username, role FROM users');
});

ipcMain.handle('add-user', async (event, { username, password, role }) => {
  try {
    const master = await get('SELECT password_hash FROM users WHERE role = "master"');
    if (master) {
      const hashedIncoming = crypto.createHash('sha256').update(password).digest('hex');
      if (password === master.password_hash || hashedIncoming === master.password_hash) {
        return { success: false, error: 'PASSWORD_MATCH_MASTER' };
      }
    }
    await run('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)', [username, password, role]);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('update-user-password', async (event, { id, newPassword }) => {
  try {
    const targetUser = await get('SELECT role FROM users WHERE id = ?', [id]);
    if (!targetUser) return { success: false, error: 'User not found' };

    if (targetUser.role !== 'master') {
      const master = await get('SELECT password_hash FROM users WHERE role = "master"');
      if (master) {
        const hashedIncoming = crypto.createHash('sha256').update(newPassword).digest('hex');
        if (newPassword === master.password_hash || hashedIncoming === master.password_hash) {
          return { success: false, error: 'PASSWORD_MATCH_MASTER' };
        }
      }
    }
    
    // Master passwords are saved as SHA256 hashes
    const passToSave = targetUser.role === 'master' ? crypto.createHash('sha256').update(newPassword).digest('hex') : newPassword;
    
    await run('UPDATE users SET password_hash = ? WHERE id = ?', [passToSave, id]);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('save-user-preference', async (event, { userId, language, theme }) => {
  try {
    await run('UPDATE users SET preferred_language = ?, preferred_theme = ? WHERE id = ?', [language, theme, userId]);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('delete-user', async (event, id) => {
  try {
    await run('DELETE FROM users WHERE id = ?', [id]);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Security: Clock Tampering Detection
setInterval(() => {
  const currentTime = Date.now();
  if (currentTime < lastSystemTime - 5000) {
    if (mainWindow) {
      mainWindow.webContents.send('security-lock', 'Clock tampering detected');
    }
  }
  lastSystemTime = currentTime;
}, 10000);

// --- Inventory Management ---

// Categories
ipcMain.handle('get-categories', async () => {
  return await query('SELECT * FROM categories ORDER BY name ASC');
});

ipcMain.handle('add-category', async (event, name) => {
  try {
    const result = await run('INSERT INTO categories (name) VALUES (?)', [name]);
    return { success: true, id: result.id };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Products
ipcMain.handle('get-products', async (event, filters = {}) => {
  let sql = `
    SELECT p.*, c.name as category_name, s.name as supplier_name 
    FROM products p 
    LEFT JOIN categories c ON p.category_id = c.id 
    LEFT JOIN suppliers s ON p.supplier_id = s.id
    WHERE p.is_active = 1
  `;
  const params = [];
  
  if (filters.search) {
    sql += ' AND (p.name LIKE ? OR c.name LIKE ? OR s.name LIKE ?)';
    params.push(`%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`);
  }
  
  if (filters.categoryId) {
    sql += ' AND p.category_id = ?';
    params.push(filters.categoryId);
  }
  
  return await query(sql, params);
});

ipcMain.handle('save-product', async (event, product) => {
  try {
    let categoryId = null;
    if (product.category_name) {
      const cat = await get('SELECT id FROM categories WHERE name = ?', [product.category_name]);
      if (cat) categoryId = cat.id;
      else {
        const res = await run('INSERT INTO categories (name) VALUES (?)', [product.category_name]);
        categoryId = res.id;
      }
    }

    if (product.id) {
      await run(`
        UPDATE products 
        SET name = ?, category_id = ?, cost_price = ?, selling_price = ?, quantity = ?, low_stock_threshold = ?, supplier_id = ?
        WHERE id = ?
      `, [product.name, categoryId, product.cost_price, product.selling_price, product.quantity, product.low_stock_threshold, product.supplier_id, product.id]);
    } else {
      await run(`
        INSERT INTO products (name, category_id, cost_price, selling_price, quantity, low_stock_threshold, supplier_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `, [product.name, categoryId, product.cost_price, product.selling_price, product.quantity, product.low_stock_threshold, product.supplier_id]);
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('delete-product', async (event, id) => {
  try {
    await run('UPDATE products SET is_active = 0 WHERE id = ?', [id]);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// --- Sales & Transactions ---

ipcMain.handle('complete-sale', async (event, { cashierId, items, total }) => {
  try {
    // Start transaction (simplified as sqlite3 doesn't have a direct promise-based transaction helper in this wrapper yet)
    // We'll use a series of runs
    const saleResult = await run('INSERT INTO sales (total_amount, cashier_id) VALUES (?, ?)', [total, cashierId]);
    const saleId = saleResult.id;

    for (const item of items) {
      await run('INSERT INTO sale_items (sale_id, product_id, quantity, unit_price, subtotal) VALUES (?, ?, ?, ?, ?)', 
        [saleId, item.id, item.qty, item.selling_price, item.qty * item.selling_price]);
      
      // Reduce Stock
      await run('UPDATE products SET quantity = quantity - ? WHERE id = ?', [item.qty, item.id]);
    }

    // Check for low stock alerts
    const lowStockAlerts = [];
    for (const item of items) {
        const prod = await get('SELECT name, quantity, low_stock_threshold FROM products WHERE id = ?', [item.id]);
        if (prod && prod.quantity <= prod.low_stock_threshold) {
            lowStockAlerts.push({ name: prod.name, qty: prod.quantity });
        }
    }

    // Fetch full details for the response
    const saleData = await get('SELECT s.*, u.username as cashier_name FROM sales s LEFT JOIN users u ON s.cashier_id = u.id WHERE s.id = ?', [saleId]);
    const itemsList = await query(`
        SELECT si.*, p.name as product_name 
        FROM sale_items si 
        LEFT JOIN products p ON si.product_id = p.id 
        WHERE si.sale_id = ?
    `, [saleId]);

    return { success: true, saleId, sale: saleData, items: itemsList, lowStockAlerts };
  } catch (err) {
    console.error("Sale Completion Error:", err);
    return { success: false, error: err.message };
  }
});

// --- Analytics ---

ipcMain.handle('get-analytics-summary', async () => {
  const sales = await get('SELECT SUM(total_amount) as total FROM sales WHERE status = "completed"');
  const transactions = await get('SELECT COUNT(*) as count FROM sales WHERE status = "completed"');
  const lowStock = await get('SELECT COUNT(*) as count FROM products WHERE quantity <= low_stock_threshold AND is_active = 1');
  const expenses = await get('SELECT SUM(amount) as total FROM expenses');
  
  return {
    totalSales: sales.total || 0,
    transactionCount: transactions.count || 0,
    lowStockCount: lowStock.count || 0,
    totalExpenses: expenses ? (expenses.total || 0) : 0
  };
});

ipcMain.handle('get-sales-chart-data', async () => {
  // Last 7 days sales AND profit
  const sql = `
    SELECT 
        date(s.sale_date) as day, 
        SUM(s.total_amount) as sales,
        SUM(si.quantity * (si.unit_price - p.cost_price)) as profit
    FROM sales s
    JOIN sale_items si ON s.id = si.sale_id
    JOIN products p ON si.product_id = p.id
    WHERE s.status = "completed" AND s.sale_date >= date('now', '-7 days')
    GROUP BY day 
    ORDER BY day ASC
  `;
  return await query(sql);
});

ipcMain.handle('get-category-analytics', async () => {
    const sql = `
        SELECT c.name, SUM(si.subtotal) as revenue, SUM(si.quantity * (si.unit_price - p.cost_price)) as profit
        FROM categories c
        JOIN products p ON c.id = p.category_id
        JOIN sale_items si ON p.id = si.product_id
        JOIN sales s ON si.sale_id = s.id
        WHERE s.status = "completed"
        GROUP BY c.id
    `;
    return await query(sql);
});

ipcMain.handle('get-cashier-performance', async () => {
    const sql = `
        SELECT u.username, COUNT(s.id) as transactions, SUM(s.total_amount) as revenue
        FROM users u
        JOIN sales s ON u.id = s.cashier_id
        WHERE s.status = "completed"
        GROUP BY u.id
    `;
    return await query(sql);
});


// --- Advanced Analytics (Business Intelligence) ---

ipcMain.handle('get-advanced-analytics', async () => {
  try {
    const now = new Date();
    const currentMonth = now.toISOString().substring(0, 7);
    const lastMonthDate = new Date();
    lastMonthDate.setMonth(now.getMonth() - 1);
    const lastMonth = lastMonthDate.toISOString().substring(0, 7);

    // 1. Monthly Growth
    const monthlySalesRes = await get('SELECT SUM(total_amount) as total FROM sales WHERE sale_date LIKE ?', [`${currentMonth}%`]);
    const prevMonthlySalesRes = await get('SELECT SUM(total_amount) as total FROM sales WHERE sale_date LIKE ?', [`${lastMonth}%`]);
    
    // 2. Top Products
    const topProducts = await query(`
      SELECT p.name, SUM(si.quantity) as qty, SUM(si.subtotal) as revenue 
      FROM sale_items si 
      JOIN products p ON si.product_id = p.id 
      GROUP BY p.id ORDER BY revenue DESC LIMIT 5
    `);

    // 3. Peak Hours
    const peakHours = await query(`
      SELECT strftime('%H', sale_date) as hour, COUNT(*) as count 
      FROM sales GROUP BY hour ORDER BY hour ASC
    `);

    // 4. Expense Breakdown
    const expenseBreakdown = await query('SELECT category, SUM(amount) as total FROM expenses GROUP BY category');

    // 5. Inventory Valuation
    const inventoryVal = await get('SELECT SUM(quantity * cost_price) as cost, SUM(quantity * selling_price) as retail FROM products');

    // 6. High Margin Products
    const highMargins = await query(`
      SELECT name, ((selling_price - cost_price) / CAST(CASE WHEN selling_price > 0 THEN selling_price ELSE 1 END AS FLOAT) * 100) as margin 
      FROM products WHERE selling_price > 0 ORDER BY margin DESC LIMIT 5
    `);

    return {
      growth: {
        current: monthlySalesRes ? (monthlySalesRes.total || 0) : 0,
        previous: prevMonthlySalesRes ? (prevMonthlySalesRes.total || 0) : 0
      },
      topProducts: topProducts || [],
      peakHours: peakHours || [],
      expenseBreakdown: expenseBreakdown || [],
      inventoryVal: {
        cost: inventoryVal ? (inventoryVal.cost || 0) : 0,
        retail: inventoryVal ? (inventoryVal.retail || 0) : 0
      },
      highMargins: highMargins || []
    };
  } catch (err) {
    console.error("BI Analytics Error:", err);
    return null;
  }
});

// --- Sales History & Receipts ---

ipcMain.handle('get-sales-history', async () => {
    return await query(`
        SELECT s.*, u.username as cashier_name 
        FROM sales s 
        LEFT JOIN users u ON s.cashier_id = u.id 
        ORDER BY s.sale_date DESC 
        LIMIT 100
    `);
});

ipcMain.handle('get-sale-details', async (event, saleId) => {
    const sale = await get('SELECT s.*, u.username as cashier_name FROM sales s LEFT JOIN users u ON s.cashier_id = u.id WHERE s.id = ?', [saleId]);
    const items = await query(`
        SELECT si.*, p.name as product_name 
        FROM sale_items si 
        LEFT JOIN products p ON si.product_id = p.id 
        WHERE si.sale_id = ?
    `, [saleId]);
    return { sale, items };
});


// --- Expenses ---

ipcMain.handle('get-expenses', async () => {
  return await query('SELECT * FROM expenses ORDER BY expense_date DESC');
});

ipcMain.handle('add-expense', async (event, expense) => {
  try {
    await run('INSERT INTO expenses (description, amount, category) VALUES (?, ?, ?)', 
      [expense.description, expense.amount, expense.category]);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('delete-expense', async (event, id) => {
  try {
    await run('DELETE FROM expenses WHERE id = ?', [id]);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// --- Reports ---

ipcMain.handle('get-daily-sales', async (event, date) => {
  const sql = `
    SELECT s.*, u.username as cashier_name 
    FROM sales s 
    LEFT JOIN users u ON s.cashier_id = u.id 
    WHERE date(s.sale_date) = ? AND s.status = "completed"
  `;
  return await query(sql, [date]);
});

ipcMain.handle('get-monthly-report-data', async () => {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - 30);
    const startStr = startDate.toISOString().split('T')[0];

    const sales = await get('SELECT SUM(total_amount) as total, COUNT(*) as count FROM sales WHERE status = "completed" AND sale_date >= ?', [startStr]);
    const expenses = await get('SELECT SUM(amount) as total FROM expenses WHERE expense_date >= ?', [startStr]);
    const profit = await get(`
        SELECT SUM(si.quantity * (si.unit_price - p.cost_price)) as total
        FROM sale_items si
        JOIN sales s ON si.sale_id = s.id
        JOIN products p ON si.product_id = p.id
        WHERE s.status = "completed" AND s.sale_date >= ?
    `, [startStr]);

    return {
        period: `Du ${startStr} au Aujourd'hui`,
        totalSales: sales.total || 0,
        transactionCount: sales.count || 0,
        totalExpenses: expenses.total || 0,
        netProfit: (profit.total || 0) - (expenses.total || 0),
        topCategory: await get(`
            SELECT c.name, SUM(si.subtotal) as total
            FROM categories c
            JOIN products p ON c.id = p.category_id
            JOIN sale_items si ON p.id = si.product_id
            JOIN sales s ON si.sale_id = s.id
            WHERE s.status = "completed" AND s.sale_date >= ?
            GROUP BY c.id ORDER BY total DESC LIMIT 1
        `, [startStr])
    };
});

// --- Suppliers ---

ipcMain.handle('get-suppliers', async () => {
  return await query('SELECT * FROM suppliers ORDER BY name ASC');
});

ipcMain.handle('save-supplier', async (event, supplier) => {
  try {
    if (supplier.id) {
      await run('UPDATE suppliers SET name = ?, contact_person = ?, phone = ?, email = ?, address = ? WHERE id = ?', 
        [supplier.name, supplier.contact_person, supplier.phone, supplier.email, supplier.address, supplier.id]);
    } else {
      await run('INSERT INTO suppliers (name, contact_person, phone, email, address) VALUES (?, ?, ?, ?, ?)', 
        [supplier.name, supplier.contact_person, supplier.phone, supplier.email, supplier.address]);
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('delete-supplier', async (event, id) => {
  try {
    await run('DELETE FROM suppliers WHERE id = ?', [id]);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('save-receipt', async (event, { id, buffer }) => {
    const receiptsDir = path.join(app.getPath('userData'), 'receipts');
    if (!fs.existsSync(receiptsDir)) fs.mkdirSync(receiptsDir);
    const filePath = path.join(receiptsDir, `Ticket_${id}.pdf`);
    fs.writeFileSync(filePath, Buffer.from(buffer));
    return filePath;
});

ipcMain.handle('open-file', async (event, filePath) => {
    await shell.openPath(filePath);
});

// App Lifecycle
app.whenReady().then(async () => {






  initializeDatabase();
  
  try {
    const settingsCount = await get('SELECT count(*) as count FROM store_settings');
    if (settingsCount && settingsCount.count === 0) {
      await run('INSERT INTO store_settings (id, name, language, theme, last_monthly_report) VALUES (1, "My Store", "fr", "light", ?)', [Date.now().toString()]);
    } else {
      // If setting exists but column is null, fill it
      const s = await get('SELECT last_monthly_report FROM store_settings WHERE id = 1');
      if (!s.last_monthly_report) {
        await run('UPDATE store_settings SET last_monthly_report = ? WHERE id = 1', [Date.now().toString()]);
      }
    }
  } catch (err) {
    console.error('DB Init Error:', err);
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});



