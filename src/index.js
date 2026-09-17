const { app, BrowserWindow, ipcMain, shell, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { initializeDatabase, db, query, get, run, importProductsFromCSV, importProductsFromPDF } = require('./database');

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
  // Remove default File, Edit, View menu bar completely
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 768,
    title: 'Store Manager',
    icon: path.join(__dirname, '../assets/icon.ico'),
    backgroundColor: '#f3f3f3',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);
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
    return settings || { language: 'fr', theme: 'light', currency: 'XAF' };
  } catch (error) {
    return { language: 'fr', theme: 'light', currency: 'XAF' };
  }
});

ipcMain.on('save-setting', async (event, { key, value }) => {
  await run(`UPDATE store_settings SET ${key} = ? WHERE id = 1`, [value]);
});

// Licensing & Setup
ipcMain.handle('get-machine-id', async () => {
  let id = "";
  try {
    id = machineIdSync();
  } catch (e) {
    console.error("Machine ID Error:", e);
  }

  // Fallback to persisted ID if machineIdSync fails or returns empty
  if (!id) {
    const persisted = await get('SELECT uuid FROM license WHERE id = 1');
    if (persisted && persisted.uuid) {
      id = persisted.uuid;
    } else {
      // Generate a stable-ish random ID and store it temporarily or just return it
      id = "SM-" + Math.random().toString(36).substring(2, 12).toUpperCase();
    }
  }
  return id;
});

ipcMain.handle('refresh-machine-id', async () => {
  const newId = "SM-" + Math.random().toString(36).substring(2, 12).toUpperCase();
  return newId;
});


ipcMain.handle('check-app-status', async () => {
  const license = await get('SELECT * FROM license WHERE id = 1');
  const masterUser = await get('SELECT * FROM users WHERE role = "master"');
  const currentMachineId = machineIdSync();
  
  let daysLeft = null;
  let isExpired = false;
  let statusMessage = "Unlicensed";
  let isActivated = false;

  if (license && license.uuid === currentMachineId) {
    isActivated = true;
    if (license.expiry_date) {
      const expiry = new Date(license.expiry_date);
      const now = new Date();
      const diffMs = expiry - now;

      if (diffMs <= 0) {
        isExpired = true;
        isActivated = false;
        daysLeft = 0;
        statusMessage = "Expired";
      } else {
        daysLeft = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
        if (diffMs < 60 * 60 * 1000) { // Less than 1 hour
          const mins = Math.ceil(diffMs / (1000 * 60));
          statusMessage = `${mins} mins remaining`;
        } else if (diffMs < 24 * 60 * 60 * 1000) { // Less than 1 day
          statusMessage = `Expires today`;
        } else {
          statusMessage = `${daysLeft} days remaining`;
        }
      }
    }
  } else if (license && license.uuid !== currentMachineId) {
    statusMessage = "Invalid Machine ID";
  }

  return {
    isActivated: isActivated,
    isExpired: isExpired,
    daysLeft: daysLeft,
    statusMessage: statusMessage,
    hasMaster: !!masterUser,
    machineId: currentMachineId,
    planType: license ? license.plan_type : null,
    maxCashiers: license ? license.max_cashiers : 'UNL',
    expiryDate: license ? license.expiry_date : null,
    resetNonce: license ? license.reset_nonce : 0
  };
});



const SECRET = "YOUNGZ-BRAIN-STORE-2024";
const DURATIONS = ["5M", "2W", "1MO", "2MO", "3MO", "4MO", "5MO", "6MO", "7MO", "8MO", "9MO", "10MO", "11MO", "1YR", "PERM"];
const LIMITS = ["1", "2", "3", "5", "10", "20", "UNL"];

function generateKey(machineId, code = "PERM") {
    const mid = machineId.trim().toLowerCase().replace(/-/g, "").replace(/ /g, "");
    const data = `${mid}:${code}`;
    const hmac = crypto.createHmac('sha256', SECRET);
    hmac.update(data);
    const raw = hmac.digest('hex').toUpperCase();
    
    let grouped = [];
    for (let i = 0; i < 25; i += 5) {
        grouped.push(raw.substring(i, i + 5));
    }
    return grouped.join("-");
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const EPOCH = 1704067200000; // Jan 1, 2024

function decode32(str) {
  let res = 0;
  for (let char of str) {
    const idx = ALPHABET.indexOf(char);
    if (idx === -1) return -1;
    res = (res * 32) + idx;
  }
  return res;
}

function verifyKey(machineId, key) {
  key = key.trim().toUpperCase();
  const parts = key.split('-');
  
  // New Format: SIG1-SIG2-SIG3-EXP-META (5 segments)
  if (parts.length === 5) {
    const [s1, s2, s3, s4, s5] = parts;
    const mid = machineId.trim().toLowerCase().replace(/-/g, "").replace(/ /g, "");
    
    // Check Signature
    const data = `${mid}:${s4}:${s5}`;
    const hmac = crypto.createHmac('sha256', SECRET);
    hmac.update(data);
    const sig = hmac.digest('hex').toUpperCase();
    
    if (sig.startsWith(s1 + s2 + s3)) {
      const minsSinceEpoch = decode32(s4);
      const metaValue = decode32(s5);
      if (minsSinceEpoch === -1 || metaValue === -1) return null;

      const expiryTime = EPOCH + (minsSinceEpoch * 60000);
      const nonce = metaValue & 0x1FFF; // 13 bits
      const planIdx = (metaValue >> 13) & 0xF; // 4 bits
      const limitIdx = (metaValue >> 17) & 0x7; // 3 bits

      return {
        duration: DURATIONS[planIdx] || 'CUSTOM',
        limit: LIMITS[limitIdx] || 'UNL',
        fixedExpiry: new Date(expiryTime).toISOString()
      };
    }
  }

  // Fallback: Legacy simple HMAC keys
  for (const d of DURATIONS) {
    for (const l of LIMITS) {
      const code = `${d}:C${l}`;
      if (generateKey(machineId, code) === key) {
        return { duration: d, limit: l };
      }
    }
  }
  return null;
}

ipcMain.handle('activate-license', async (event, { key, uuid }) => {
  const info = verifyKey(uuid, key);
  
  if (!info) {
    return { success: false, error: 'Clé de licence invalide pour cette machine' };
  }

  // Check if key is already expired (for generation-based keys)
  if (info.fixedExpiry && new Date(info.fixedExpiry) < new Date()) {
    return { success: false, error: 'Cette clé de licence a déjà expiré' };
  }
  
  try {
    const { duration: planCode, limit: maxCashiers, fixedExpiry } = info;
    let expiryDate = fixedExpiry;

    if (!expiryDate) {
      // Legacy path: Calculate expiry from activation date
      let ms = 0;
      if (planCode === '5M') ms = 5 * 60 * 1000;
      else if (planCode === '2W') ms = 14 * 24 * 60 * 60 * 1000;
      else if (planCode.endsWith('MO')) ms = parseInt(planCode) * 30 * 24 * 60 * 60 * 1000;
      else if (planCode === '1YR') ms = 365 * 24 * 60 * 60 * 1000;

      expiryDate = planCode === 'PERM' ? '2099-12-31T23:59:59.000Z' : new Date(Date.now() + ms).toISOString();
    }
    
    await run('DELETE FROM license'); 
    await run('INSERT INTO license (id, license_key, uuid, plan_type, expiry_date, max_cashiers) VALUES (1, ?, ?, ?, ?, ?)', 
      [key, uuid, planCode, expiryDate, maxCashiers]);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('reset-master-password', async (event, { key, uuid, newPassword }) => {
    try {
        const mid = uuid.trim().toLowerCase().replace(/-/g, "").replace(/ /g, "");
        const parts = key.trim().toUpperCase().split('-');
        
        let isValid = false;
        if (parts.length === 5 && parts[3] === 'RESET') {
            const [s1, s2, s3, _, s5] = parts;
            const data = `${mid}:RESET:${s5}`;
            const hmac = crypto.createHmac('sha256', SECRET).update(data).digest('hex').toUpperCase();
            if (hmac.startsWith(s1 + s2 + s3)) {
                isValid = true;
            }
        }
        
        if (isValid) {
            // Check if key already used
            const license = await get('SELECT last_reset_key FROM license WHERE id = 1');
            if (license && license.last_reset_key === key) {
                return { success: false, error: 'Cette clé a déjà été utilisée' };
            }
            
            const hashed = hashPassword(newPassword);
            await run('UPDATE users SET password_hash = ? WHERE role = "master"', [hashed]);
            await run('UPDATE license SET last_reset_key = ? WHERE id = 1', [key]);
            return { success: true };
        }
        return { success: false, error: 'Clé de récupération invalide' };
    } catch (err) {
        return { success: false, error: err.message };
    }
});




ipcMain.handle('setup-app', async (event, { storeName, username, password }) => {
  try {
    await run('UPDATE store_settings SET name = ?, last_monthly_report = ? WHERE id = 1', [storeName, Date.now().toString()]);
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
    const license = await get('SELECT max_cashiers FROM license WHERE id = 1');
    const limit = license ? license.max_cashiers : 'UNL';

    if (limit !== 'UNL') {
      const cashiersCount = await get('SELECT COUNT(*) as count FROM users WHERE role = "cashier"');
      if (cashiersCount.count >= parseInt(limit)) {
        return { success: false, error: `Limite de licence atteinte (${limit} caissiers max)` };
      }
    }

    // Block if matches Master Password
    const master = await get('SELECT password_hash FROM users WHERE role = "master"');
    if (master) {
      const hashedIncoming = crypto.createHash('sha256').update(password).digest('hex');
      if (password === master.password_hash || hashedIncoming === master.password_hash) {
        return { success: false, error: 'PASSWORD_MATCH_MASTER' };
      }
    }

    // Block if matches ANY other user's password
    const existingWithPass = await get('SELECT id FROM users WHERE password_hash = ? OR password_hash = ?', [password, crypto.createHash('sha256').update(password).digest('hex')]);
    if (existingWithPass) {
        return { success: false, error: 'Ce mot de passe est déjà utilisé par un autre utilisateur.' };
    }

    const passToSave = role === 'master' ? crypto.createHash('sha256').update(password).digest('hex') : password;
    await run('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)', [username, passToSave, role]);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('update-user-password', async (event, { id, newPassword, adminPassword }) => {
  try {
    // Verify Admin Password
    const master = await get('SELECT password_hash FROM users WHERE role = "master"');
    if (!master) return { success: false, error: 'Master account not found' };
    
    const hashedAdminIncoming = crypto.createHash('sha256').update(adminPassword).digest('hex');
    if (adminPassword !== master.password_hash && hashedAdminIncoming !== master.password_hash) {
      return { success: false, error: 'ADMIN_AUTH_FAILED' };
    }

    const targetUser = await get('SELECT role FROM users WHERE id = ?', [id]);
    if (!targetUser) return { success: false, error: 'User not found' };

    if (targetUser.role !== 'master') {
      const hashedIncoming = crypto.createHash('sha256').update(newPassword).digest('hex');
      if (newPassword === master.password_hash || hashedIncoming === master.password_hash) {
        return { success: false, error: 'PASSWORD_MATCH_MASTER' };
      }
    }
    
    // Block if matches ANY other user's password (excluding the current user)
    const existingWithPass = await get('SELECT id FROM users WHERE id != ? AND (password_hash = ? OR password_hash = ?)', [id, newPassword, crypto.createHash('sha256').update(newPassword).digest('hex')]);
    if (existingWithPass) {
        return { success: false, error: 'Ce mot de passe est déjà utilisé par un autre utilisateur.' };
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
    sql += ' AND (p.name LIKE ? OR c.name LIKE ? OR s.name LIKE ? OR p.barcode LIKE ?)';
    params.push(`%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`);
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

    const barcode = product.barcode && product.barcode.trim() !== '' ? product.barcode.trim() : null;

    // Optional: check for duplicate barcode
    if (barcode) {
      const existingWithBarcode = await get(
        'SELECT id, name FROM products WHERE barcode = ? AND is_active = 1 AND id != ?',
        [barcode, product.id || 0]
      );
      if (existingWithBarcode) {
        return { success: false, error: `Barcode "${barcode}" is already assigned to "${existingWithBarcode.name}".` };
      }
    }

    if (product.id) {
      await run(`
        UPDATE products 
        SET name = ?, category_id = ?, cost_price = ?, selling_price = ?, quantity = ?, low_stock_threshold = ?, supplier_id = ?, barcode = ?
        WHERE id = ?
      `, [product.name, categoryId, product.cost_price, product.selling_price, product.quantity, product.low_stock_threshold, product.supplier_id, barcode, product.id]);
    } else {
      await run(`
        INSERT INTO products (name, category_id, cost_price, selling_price, quantity, low_stock_threshold, supplier_id, barcode)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, [product.name, categoryId, product.cost_price, product.selling_price, product.quantity, product.low_stock_threshold, product.supplier_id, barcode]);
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

    // 6. High Margin Products (all products)
    const highMargins = await query(`
      SELECT name, ((selling_price - cost_price) / CAST(CASE WHEN selling_price > 0 THEN selling_price ELSE 1 END AS FLOAT) * 100) as margin 
      FROM products WHERE selling_price > 0 ORDER BY margin DESC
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
    return {
      growth: { current: 0, previous: 0 },
      topProducts: [],
      peakHours: [],
      expenseBreakdown: [],
      inventoryVal: { cost: 0, retail: 0 },
      highMargins: []
    };
  }
});

// --- Product Velocity ---
ipcMain.handle('get-product-velocity', async () => {
  try {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const cutoff = thirtyDaysAgo.toISOString();

    // Get all products with their 30-day sales data
    const products = await query(`
      SELECT 
        p.id, p.name, p.quantity, p.selling_price,
        COALESCE(SUM(si.quantity), 0) as units_sold,
        COALESCE(SUM(si.subtotal), 0) as revenue,
        COUNT(DISTINCT s.id) as num_transactions,
        MAX(s.sale_date) as last_sale_date
      FROM products p
      LEFT JOIN sale_items si ON p.id = si.product_id
      LEFT JOIN sales s ON si.sale_id = s.id AND s.sale_date >= ? AND s.status = 'completed'
      GROUP BY p.id
      ORDER BY units_sold DESC
    `, [cutoff]);

    // Classify: fast = top 33% sellers (>avg sales), slow = sold but low, dead = 0 sales in 30 days
    const avgSold = products.length > 0
      ? products.reduce((sum, p) => sum + p.units_sold, 0) / products.length
      : 0;

    const fastSellers = [];
    const slowMovers = [];
    const deadProducts = [];

    for (const p of products) {
      if (p.units_sold === 0) {
        deadProducts.push(p);
      } else if (p.units_sold >= avgSold && avgSold > 0) {
        fastSellers.push(p);
      } else {
        slowMovers.push(p);
      }
    }

    return { fastSellers, slowMovers, deadProducts };
  } catch (err) {
    console.error('Product Velocity Error:', err);
    return { fastSellers: [], slowMovers: [], deadProducts: [] };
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

ipcMain.handle('get-daily-sales', async (event, { date, productId }) => {
  const salesSql = `
    SELECT s.*, u.username as cashier_name, GROUP_CONCAT(p.name, ', ') as product_names
    FROM sales s 
    LEFT JOIN users u ON s.cashier_id = u.id 
    JOIN sale_items si ON s.id = si.sale_id
    JOIN products p ON si.product_id = p.id
    WHERE date(s.sale_date) = ? AND s.status = "completed"
    ${productId ? 'AND si.product_id = ?' : ''}
    GROUP BY s.id
  `;
  const sales = await query(salesSql, productId ? [date, productId] : [date]);

  const summarySql = `
    SELECT p.name, SUM(si.quantity) as total_qty, SUM(si.subtotal) as total_revenue
    FROM sale_items si
    JOIN products p ON si.product_id = p.id
    JOIN sales s ON si.sale_id = s.id
    WHERE date(s.sale_date) = ? AND s.status = "completed"
    ${productId ? 'AND p.id = ?' : ''}
    GROUP BY p.id
    ORDER BY total_qty DESC
  `;
  const summary = await query(summarySql, productId ? [date, productId] : [date]);

  return { sales, summary };
});


ipcMain.handle('get-monthly-report-data', async (event, productId) => {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - 30);
    const startStr = startDate.toISOString().split('T')[0];

    let salesSql = 'SELECT SUM(s.total_amount) as total, COUNT(DISTINCT s.id) as count FROM sales s';
    let profitSql = `
        SELECT SUM(si.quantity * (si.unit_price - p.cost_price)) as total
        FROM sale_items si
        JOIN sales s ON si.sale_id = s.id
        JOIN products p ON si.product_id = p.id
    `;
    let salesParams = [startStr];
    let profitParams = [startStr];

    if (productId) {
        salesSql += ' JOIN sale_items si ON s.id = si.sale_id WHERE s.status = "completed" AND s.sale_date >= ? AND si.product_id = ?';
        salesParams.push(productId);
        
        profitSql += ' WHERE s.status = "completed" AND s.sale_date >= ? AND si.product_id = ?';
        profitParams.push(productId);
    } else {
        salesSql += ' WHERE s.status = "completed" AND s.sale_date >= ?';
        profitSql += ' WHERE s.status = "completed" AND s.sale_date >= ?';
    }

    const sales = await get(salesSql, salesParams);
    const expenses = await get('SELECT SUM(amount) as total FROM expenses WHERE expense_date >= ?', [startStr]);
    const profit = await get(profitSql, profitParams);

    return {
        period: `Last 30 Days (${productId ? 'Filtered' : 'All Products'})`,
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
            ${productId ? 'AND si.product_id = ?' : ''}
            GROUP BY c.id ORDER BY total DESC LIMIT 1
        `, productId ? [startStr, productId] : [startStr]),
        products: await query(`
            SELECT p.name, SUM(si.quantity) as qty_sold, SUM(si.subtotal) as revenue
            FROM products p
            JOIN sale_items si ON p.id = si.product_id
            JOIN sales s ON si.sale_id = s.id
            WHERE s.status = "completed" AND s.sale_date >= ?
            ${productId ? 'AND p.id = ?' : ''}
            GROUP BY p.id
            ORDER BY qty_sold DESC
        `, productId ? [startStr, productId] : [startStr])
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

ipcMain.handle('backup-database', async () => {
  const result = await dialog.showSaveDialog({
    title: 'Sauvegarder la base de données',
    defaultPath: path.join(app.getPath('documents'), `store_backup_${new Date().toISOString().split('T')[0]}.db`),
    filters: [{ name: 'SQLite Database', extensions: ['db'] }]
  });

  if (!result.canceled && result.filePath) {
    try {
      const dbPath = path.join(app.getPath('userData'), 'store.db');
      fs.copyFileSync(dbPath, result.filePath);
      return { success: true, path: result.filePath };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }
  return { success: false, error: 'Cancelled' };
});


ipcMain.handle('save-receipt', async (event, { id, buffer }) => {
    const receiptsDir = path.join(app.getPath('userData'), 'receipts');
    if (!fs.existsSync(receiptsDir)) fs.mkdirSync(receiptsDir, { recursive: true });
    const filePath = path.join(receiptsDir, `Ticket_${id}.pdf`);
    const data = buffer instanceof ArrayBuffer
      ? Buffer.from(new Uint8Array(buffer))
      : Buffer.from(buffer);
    fs.writeFileSync(filePath, data);
    return filePath;
});

ipcMain.handle('open-file', async (event, filePath) => {
    await shell.openPath(filePath);
});

ipcMain.handle('import-inventory', async () => {
  try {
    const dialogOptions = {
      title: 'Import Inventory',
      properties: ['openFile'],
      filters: [
        { name: 'CSV & PDF Files', extensions: ['csv', 'pdf'] },
        { name: 'CSV Files', extensions: ['csv'] },
        { name: 'PDF Files', extensions: ['pdf'] }
      ]
    };
    const { canceled, filePaths } = mainWindow
      ? await dialog.showOpenDialog(mainWindow, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);
    if (canceled || !filePaths || filePaths.length === 0) {
      return { success: false, error: 'User cancelled' };
    }
    const filePath = filePaths[0];
    const ext = path.extname(filePath).toLowerCase();
    let result;
    if (ext === '.csv') {
      result = await importProductsFromCSV(filePath);
    } else if (ext === '.pdf') {
      result = await importProductsFromPDF(filePath);
    } else {
      return { success: false, error: 'Unsupported file type' };
    }
    return result;
  } catch (err) {
    console.error('Import Inventory Error:', err);
    return { success: false, error: err.message };
  }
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



