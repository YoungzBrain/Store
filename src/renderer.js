// --- Global State ---
let currentLocale = {};
let currentSettings = { name: 'Store', language: 'fr', theme: 'light' };
let currentUser = null;
let cart = [];
let allProducts = [];
let notifications = [];

// --- Init ---
async function init() {
    try {
        currentSettings = await window.electronAPI.getSettings() || currentSettings;
        document.documentElement.setAttribute('data-theme', currentSettings.theme);
        currentLocale = await window.electronAPI.getLocale(currentSettings.language) || {};
        const status = await window.electronAPI.checkAppStatus();
        if (!status.isActivated || !status.hasMaster) showScreen('setup-screen');
        else showScreen('login-screen');

        // Security Lock Listener
        window.electronAPI.onSecurityLock((reason) => {
            document.getElementById('security-reason').textContent = reason;
            document.getElementById('security-overlay').style.display = 'flex';
        });

        setupEventListeners();
        checkMonthlyReport();
    } catch (e) { console.error("Init Failure:", e); showScreen('login-screen'); }
}

function refreshShellUI() {
    if (!currentLocale.nav) return;

    // Sidebar
    const navItems = {
        'sales': currentLocale.nav.sales,
        'inventory': currentLocale.nav.inventory,
        'suppliers': currentLocale.nav.suppliers,
        'expenses': currentLocale.nav.expenses,
        'reports': currentLocale.nav.reports,
        'analytics': currentLocale.nav.analytics,
        'settings': currentLocale.nav.settings
    };

    document.querySelectorAll('.nav-item').forEach(item => {
        const view = item.dataset.view;
        if (navItems[view]) {
            const icon = item.innerHTML.split(' ')[0]; // Preserve icon
            item.innerHTML = `${icon} ${navItems[view]}`;
        }
    });

    // Header & Logout
    const btnLogout = document.getElementById('btn-logout');
    if (btnLogout) btnLogout.innerHTML = `<span>🚪</span> ${currentLocale.nav.logout}`;

    const shopLabel = document.querySelector('label[for="set-name"]');
    if (shopLabel) shopLabel.textContent = currentLocale.settings.shop_name;
}

function showScreen(id) {
    ['setup-screen', 'login-screen', 'app-shell'].forEach(s => {
        const el = document.getElementById(s);
        if (el) el.style.display = (s === id) ? 'flex' : 'none';
    });
    // Auto-focus the password field when login screen appears
    if (id === 'login-screen') {
        const label = document.getElementById('label-password');
        const btn = document.getElementById('btn-login');
        if (label) label.textContent = currentLocale.login?.label || "Code d'Accès";
        if (btn) btn.textContent = currentLocale.login?.button || "DÉVERROUILLER";

        setTimeout(() => {
            const passInput = document.getElementById('password');
            if (passInput) {
                passInput.value = '';
                passInput.focus();
            }
        }, 150);
    }
}

async function switchView(viewId) {
    const container = document.getElementById('view-container');
    if (!container) return;
    document.querySelectorAll('.nav-item').forEach(i => i.classList.toggle('active', i.dataset.view === viewId));
    // Role-based view protection
    const restrictedViews = ['analytics', 'suppliers', 'expenses', 'reports'];
    if (currentUser?.role === 'cashier' && restrictedViews.includes(viewId)) {
        return switchView('sales');
    }

    // Set Translated Title at the top
    const title = document.getElementById('view-title');
    const nav = currentLocale.nav || {};
    if (title) title.textContent = nav[viewId] || viewId;

    // Reset Sidebar Visibility based on Role
    restrictedViews.forEach(v => {
        const el = document.querySelector(`.nav-item[data-view="${v}"]`);
        if (el) {
            el.style.display = (currentUser?.role === 'cashier') ? 'none' : 'flex';
        }
    });

    // Update Sidebar Labels instantly
    if (document.getElementById('nav-sales')) document.getElementById('nav-sales').textContent = nav.sales || 'Ventes';
    if (document.getElementById('nav-inventory')) document.getElementById('nav-inventory').textContent = nav.inventory || 'Inventaire';
    if (document.getElementById('nav-suppliers')) document.getElementById('nav-suppliers').textContent = nav.suppliers || 'Fournisseurs';
    if (document.getElementById('nav-expenses')) document.getElementById('nav-expenses').textContent = nav.expenses || 'Dépenses';
    if (document.getElementById('nav-reports')) document.getElementById('nav-reports').textContent = nav.reports || 'Rapports';
    if (document.getElementById('nav-analytics')) document.getElementById('nav-analytics').textContent = nav.analytics || 'Analytiques';
    if (document.getElementById('nav-settings')) document.getElementById('nav-settings').textContent = nav.settings || 'Paramètres';
    if (document.getElementById('nav-logout')) document.getElementById('nav-logout').textContent = nav.logout || 'Déconnexion';

    container.innerHTML = '<div class="p-8 text-center">Chargement...</div>';
    try {
        if (viewId === 'sales') await renderSales();
        else if (viewId === 'inventory') await renderInventory();
        else if (viewId === 'analytics') await renderAnalytics();
        else if (viewId === 'suppliers') await renderSuppliers();
        else if (viewId === 'expenses') await renderExpenses();
        else if (viewId === 'reports') renderReports();
        else if (viewId === 'settings') renderSettings();

        // Force focus on the first input found in the new view
        setTimeout(() => {
            const firstInput = container.querySelector('input:not([readonly])');
            if (firstInput) firstInput.focus();
        }, 100);
    } catch (e) { container.innerHTML = `<div class="error-msg">Erreur: ${e.message}</div>`; }
}

// --- Sales Module ---
async function renderSales() {
    document.getElementById('view-container').innerHTML = `
        <div class="sales-tabs"><button class="sales-tab-btn active" id="tab-pos">🛒 ${currentLocale.sales.title}</button><button class="sales-tab-btn" id="tab-history">📜 ${currentLocale.sales.history}</button></div>
        <div id="sales-content" class="mt-4"></div>`;
    document.getElementById('tab-pos').onclick = () => { renderPOS(); document.getElementById('tab-pos').classList.add('active'); document.getElementById('tab-history').classList.remove('active'); };
    document.getElementById('tab-history').onclick = () => { renderSalesHistory(); document.getElementById('tab-history').classList.add('active'); document.getElementById('tab-pos').classList.remove('active'); };
    await renderPOS();
}

async function renderPOS() {
    allProducts = await window.electronAPI.getProducts() || [];
    const content = document.getElementById('sales-content');
    if (!content) return;
    content.innerHTML = `
        <div class="sales-layout animate-fade-in">
            <div class="products-section card">
                <div class="header-tools mb-4"><input type="text" id="pos-search" placeholder="🔍 ${currentLocale.sales.search}" class="search-input" oninput="filterPOS(this.value)"></div>
                <div class="products-grid" id="pos-grid"></div>
            </div>
            <div class="cart-section card">
                <h3>${currentLocale.sales.cart}</h3><div id="cart-list" class="cart-items"></div>
                <div class="cart-total">${currentLocale.sales.total}: <span id="cart-total-value">0 XAF</span></div>
                <button id="btn-checkout" class="btn btn-primary w-full" onclick="checkout()" disabled>${currentLocale.sales.checkout}</button>
            </div>
        </div>`;
    displayProducts(allProducts);
    updateCartUI();
}

function displayProducts(products) {
    const grid = document.getElementById('pos-grid');
    if (!grid) return;
    grid.innerHTML = '';
    products.forEach(p => {
        const card = document.createElement('div');
        card.className = 'product-card';
        card.style.cursor = 'pointer';
        card.innerHTML = `<h3>${p.name}</h3><p>${p.selling_price} XAF</p><small>Stock: ${p.quantity}</small>`;

        // Left Click: Add 1
        card.addEventListener('click', () => addToCart(p, 1));

        // Right Click: Bulk Add
        card.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            showQuantityModal(p);
            return false;
        });

        grid.appendChild(card);
    });
}

window.filterPOS = (val) => {
    const filtered = allProducts.filter(p => p.name.toLowerCase().includes(val.toLowerCase()));
    displayProducts(filtered);
};

window.addToCart = (p, n = 1) => {
    const existing = cart.find(i => i.id === p.id);
    const currentQty = existing ? existing.qty : 0;
    if (currentQty + n > p.quantity) {
        alert(`❌ ${currentLocale.sales.low_stock_error}: ${p.quantity}`);
        return;
    }
    if (existing) existing.qty += n;
    else cart.push({ ...p, qty: n });
    updateCartUI();
};

window.updateCartUI = () => {
    const list = document.getElementById('cart-list');
    if (!list) return;
    list.innerHTML = cart.length ? cart.map(i => `<div class="cart-item"><div class="cart-item-info"><strong>${i.name}</strong><br><small>${i.qty} x ${i.selling_price}</small></div><div class="cart-item-price">${(i.qty * i.selling_price).toLocaleString()}</div><button class="btn-icon" onclick="removeFromCart(${i.id})">DELETE</button></div>`).join('') : `<p class="text-muted text-center py-8">${currentLocale.sales.empty_cart}</p>`;
    const total = cart.reduce((s, i) => s + (i.qty * i.selling_price), 0);
    document.getElementById('cart-total-value').textContent = total.toLocaleString() + ' XAF';
    document.getElementById('btn-checkout').disabled = cart.length === 0;
};

window.removeFromCart = (id) => { cart = cart.filter(i => i.id !== id); updateCartUI(); };

window.checkout = async () => {
    const btn = document.getElementById('btn-checkout');
    try {
        btn.disabled = true;
        const total = cart.reduce((s, i) => s + (i.qty * i.selling_price), 0);
        const res = await window.electronAPI.completeSale({ cashierId: currentUser.id, items: cart, total });
        if (res.success) {
            cart = [];
            updateCartUI();
            renderPOS();

            // USE DATA DIRECTLY FROM RESULT
            const filePath = await generateAndSaveReceipt(res.saleId, res);

            // Show Low Stock Alerts (Persistent in Notif Center)
            if (res.lowStockAlerts && res.lowStockAlerts.length > 0) {
                res.lowStockAlerts.forEach(a => {
                    const product = allProducts.find(p => p.name === a.name);
                    addNotification({
                        id: Date.now() + Math.random(),
                        title: `Stock Bas: ${a.name}`,
                        message: `Il ne reste que ${a.qty} unités.`,
                        supplierId: product ? product.supplier_id : null,
                        supplierName: product ? (product.supplier_name || 'Non lié') : 'Inconnu'
                    });
                });
            }

            if (filePath && confirm("Vente validée! Voulez-vous voir le reçu?")) {
                await window.electronAPI.openFile(filePath);
            }
        } else {
            alert("Erreur validation: " + res.error);
        }
    } catch (err) {
        alert("Critique: " + err.message);
    } finally {
        btn.disabled = false;
    }
};

window.showToast = (msg, type = 'info') => {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type} animate-fade-in`;
    toast.textContent = msg;
    document.body.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        setTimeout(() => toast.remove(), 500);
    }, 4000);
};

async function generateAndSaveReceipt(id, preData = null) {
    try {
        const data = preData || await window.electronAPI.getSaleDetails(id);
        if (!data || !data.sale) {
            alert("❌ Error: Cannot load sale data #" + id);
            return null;
        }
        const jspdfObj = window.jspdf;
        if (!jspdfObj) throw new Error("PDF Engine not loaded.");
        const doc = new jspdfObj.jsPDF({ unit: 'mm', format: [80, 150] });

        doc.setFontSize(14);
        doc.text(currentSettings.name || 'Store', 40, 10, { align: 'center' });
        doc.setFontSize(8);
        doc.text(`${currentLocale.receipt.ticket || 'Ticket'} #${id}`, 10, 20);
        const saleDate = data.sale && data.sale.sale_date ? new Date(data.sale.sale_date).toLocaleString() : 'N/A';
        doc.text(`${currentLocale.receipt.date || 'Date'}: ${saleDate}`, 10, 24);
        doc.line(10, 28, 70, 28);

        let y = 35;
        (data.items || []).forEach(i => {
            doc.text(`${i.product_name || (currentLocale.receipt.unknown || 'Unknown')}`, 10, y);
            doc.text(`${i.quantity || 0} x ${i.unit_price || 0}`, 10, y + 4);
            doc.text(`${(i.subtotal || 0).toLocaleString()}`, 70, y + 4, { align: 'right' });
            y += 10;
        });

        doc.line(10, y, 70, y);
        doc.setFontSize(10);
        const totalAmt = data.sale ? data.sale.total_amount : 0;
        doc.text(`${currentLocale.receipt.total || 'TOTAL'}: ${totalAmt.toLocaleString()} XAF`, 70, y + 8, { align: 'right' });

        doc.setFontSize(8);
        const cashier = data.sale && data.sale.cashier_name ? data.sale.cashier_name : 'Admin';
        doc.text(`${currentLocale.receipt.sold_by || 'Sold by'}: ${cashier}`, 10, y + 15);

        doc.setFontSize(9);
        doc.text(`${currentLocale.receipt.thanks || 'Thanks'}`, 40, y + 25, { align: 'center' });
        doc.setFont('Helvetica', 'bold');
        doc.text(`${currentSettings.name || 'Store'}!`, 40, y + 30, { align: 'center' });

        const arrayBuffer = doc.output('arraybuffer');
        return await window.electronAPI.saveReceipt(id, arrayBuffer);
    } catch (e) {
        alert("PDF Error: " + e.message);
        return null;
    }
}

// --- Basic Renders ---
async function renderInventory() {
    const products = await window.electronAPI.getProducts() || [];
    const isMaster = currentUser?.role === 'master';
    document.getElementById('view-container').innerHTML = `
        <div class="inventory-view animate-fade-in">
            <div class="header-tools">
                <input type="text" placeholder="${currentLocale.inventory.search || 'Search...'}" class="search-input" oninput="filterInventory(this.value)">
                ${isMaster ? `<button onclick="showProductModal()" class="btn btn-primary">+ ${currentLocale.inventory.add}</button>` : ''}
            </div>
            <div class="card mt-4 overflow-hidden">
                <table class="data-table">
                    <thead>
                        <tr>
                            <th>${currentLocale.inventory.name}</th>
                            <th>${currentLocale.inventory.category}</th>
                            <th>${currentLocale.inventory.price}</th>
                            <th>${currentLocale.inventory.stock}</th>
                            <th>${currentLocale.inventory.threshold}</th>
                            ${isMaster ? `<th>${currentLocale.inventory.actions}</th>` : ''}
                        </tr>
                    </thead>
                    <tbody id="inventory-tbody">
                        ${renderInventoryRows(products, isMaster)}
                    </tbody>
                </table>
            </div>
        </div>`;
}

function renderInventoryRows(products, isMaster) {
    return products.map(p => {
        let statusText = currentLocale.inventory.in_stock;
        let statusClass = 'status-ok';

        if (p.quantity === 0) {
            statusText = currentLocale.inventory.out_of_stock;
            statusClass = 'status-depleted';
        } else if (p.quantity <= p.low_stock_threshold) {
            statusText = currentLocale.inventory.low_stock_pill;
            statusClass = 'status-low';
        }

        return `
        <tr>
            <td><strong>${p.name}</strong></td>
            <td><span class="badge badge-outline">${p.category_name || 'General'}</span></td>
            <td>${p.selling_price.toLocaleString()} XAF</td>
            <td>${p.quantity}</td>
            <td><span class="status-pill ${statusClass}">${statusText}</span></td>
            ${isMaster ? `<td>
                <button onclick="showProductModal(${p.id})" class="btn-icon" title="${currentLocale.common.edit}">EDIT</button>
                <button onclick="deleteProduct(${p.id})" class="btn-icon" title="${currentLocale.common.delete}" style="color: #ef4444;">DELETE</button>
            </td>` : ''}
        </tr>`;
    }).join('');
}

window.filterInventory = (val) => {
    const filtered = allProducts.filter(p => p.name.toLowerCase().includes(val.toLowerCase()));
    const tbody = document.getElementById('inventory-tbody');
    if (tbody) tbody.innerHTML = renderInventoryRows(filtered, currentUser?.role === 'master');
};

async function renderSalesHistory() {
    const history = await window.electronAPI.getSalesHistory() || [];
    document.getElementById('sales-content').innerHTML = `
        <div class="card animate-fade-in"><table class="data-table"><thead><tr><th>#ID</th><th>${currentLocale.receipt.date}</th><th>${currentLocale.sales.total}</th><th>${currentLocale.sales.receipt}</th></tr></thead>
        <tbody>${history.map(s => `<tr><td>${s.id}</td><td>${new Date(s.sale_date).toLocaleString()}</td><td>${s.total_amount.toLocaleString()}</td><td><button class="btn-icon" onclick="printHistoryReceipt(${s.id})">📄</button></td></tr>`).join('')}</tbody></table></div>`;
}
window.printHistoryReceipt = async (id) => { const path = await generateAndSaveReceipt(id); if (path) window.electronAPI.openFile(path); };

async function renderSettings() {
    const isMaster = currentUser?.role === 'master';

    document.getElementById('view-container').innerHTML = `
        <div class="settings-view animate-fade-in">
            <div class="card p-0 overflow-hidden">
                <div class="flex border-b" style="background: var(--bg-main); border-bottom: 1px solid var(--border);">
                    <button class="p-4 px-8 border-b-2 font-bold" id="set-tab-gen" style="border-bottom: 3px solid var(--primary); color: var(--primary);">🏢 ${currentLocale.settings.shop}</button>
                    ${isMaster ? `<button class="p-4 px-8 font-bold" id="set-tab-users">👥 ${currentLocale.settings.team}</button>` : ''}
                </div>
                
                <div id="settings-panel" class="p-8">
                    <!-- Content injected by renderSettingsTab -->
                </div>
            </div>
        </div>`;

    document.getElementById('set-tab-gen').onclick = () => renderSettingsTab('general');
    if (isMaster) {
        document.getElementById('set-tab-users').onclick = () => renderSettingsTab('users');
    }

    renderSettingsTab('general');
}

async function renderSettingsTab(tab) {
    const isMaster = currentUser?.role === 'master';
    const panel = document.getElementById('settings-panel');
    const genTab = document.getElementById('set-tab-gen');
    const usersTab = document.getElementById('set-tab-users');

    // UI toggle
    genTab.style.borderBottom = (tab === 'general') ? '3px solid var(--primary)' : 'none';
    genTab.style.color = (tab === 'general') ? 'var(--primary)' : 'var(--text-muted)';
    if (usersTab) {
        usersTab.style.borderBottom = (tab === 'users') ? '3px solid var(--primary)' : 'none';
        usersTab.style.color = (tab === 'users') ? 'var(--primary)' : 'var(--text-muted)';
    }

    if (tab === 'general') {
        panel.innerHTML = `
            <div class="animate-fade-in" style="max-width: 500px;">
                <h3 class="mb-4">${currentLocale.settings.shop_name}</h3>
                <div class="input-group">
                    <label>${currentLocale.settings.shop_name}</label>
                    <input type="text" id="set-name" value="${currentSettings.name}" ${!isMaster ? 'disabled' : ''} style="padding: 1rem; font-size: 1.1rem; ${!isMaster ? 'background: var(--bg-muted); cursor: not-allowed;' : ''}">
                </div>
                <div class="grid grid-cols-2 gap-4 mt-4">
                    <div class="input-group">
                        <label>${currentLocale.settings.language}</label>
                        <select id="set-lang" class="w-full p-3" style="border-radius: 8px; border: 1px solid var(--border);">
                            <option value="fr" ${currentSettings.language === 'fr' ? 'selected' : ''}>Français</option>
                            <option value="en" ${currentSettings.language === 'en' ? 'selected' : ''}>English</option>
                        </select>
                    </div>
                    <div class="input-group">
                        <label>${currentLocale.settings.theme}</label>
                        <select id="set-theme" class="w-full p-3" style="border-radius: 8px; border: 1px solid var(--border);">
                            <option value="light" ${currentSettings.theme === 'light' ? 'selected' : ''}>☀️ Light</option>
                            <option value="dark" ${currentSettings.theme === 'dark' ? 'selected' : ''}>🌙 Dark</option>
                        </select>
                    </div>
                </div>
                <button onclick="saveAdvancedSettings()" class="btn btn-primary mt-8" style="padding: 1rem 2rem;">${currentLocale.settings.apply}</button>
            </div>
        `;
    } else if (tab === 'users') {
        const users = await window.electronAPI.getUsers() || [];
        panel.innerHTML = `
            <div class="animate-fade-in">
                <div class="flex justify-between items-center mb-6">
                    <h3>${currentLocale.settings.team}</h3>
                    <button onclick="showAddUserModal()" class="btn btn-primary">+ ${currentLocale.settings.add_cashier}</button>
                </div>
                <div class="card overflow-hidden">
                    <table class="data-table">
                        <thead><tr><th>${currentLocale.settings.full_name}</th><th>Role</th><th>${currentLocale.settings.access_code}</th><th>Actions</th></tr></thead>
                        <tbody>
                            ${users.map(u => `
                                <tr>
                                    <td><strong>${u.username}</strong></td>
                                    <td><span class="status-pill ${u.role === 'master' ? 'status-ok' : 'status-low'}">${u.role.toUpperCase()}</span></td>
                                    <td><code style="background: var(--bg-main); padding: 4px 8px; border-radius: 4px;">****</code></td>
                                    <td>
                                        <button onclick="showChangePasswordModal(${u.id}, '${u.username}')" class="btn-icon" style="color: var(--primary); margin-right: 8px;">🔑</button>
                                        ${u.role !== 'master' ? `<button onclick="deleteUser(${u.id})" class="btn-icon" style="color: #ef4444;">DELETE</button>` : '—'}
                                    </td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
                <p class="text-muted mt-4" style="font-size: 0.85rem;">Note: Cashiers use their personal access code to log into the system.</p>
            </div>
        `;
    }
}

window.showAddUserModal = () => {
    const html = `
        <div class="modal-header"><h3>${currentLocale.settings.add_cashier}</h3><button onclick="closeModal()" class="close-btn">&times;</button></div>
        <form onsubmit="saveUser(event)" class="p-6">
            <div class="input-group mb-4">
                <label>${currentLocale.settings.full_name}</label>
                <input type="text" id="u-name" required placeholder="Ex: Jean Dupont">
            </div>
            <div class="input-group">
                <label>${currentLocale.settings.access_code}</label>
                <input type="password" id="u-pass" required placeholder="••••">
            </div>
            <button type="submit" class="btn btn-primary w-full mt-8">${currentLocale.common.save}</button>
        </form>
    `;
    const m = document.getElementById('modal-container');
    document.getElementById('modal-content').innerHTML = html;
    m.style.display = 'flex';
};

window.saveUser = async (e) => {
    e.preventDefault();
    const username = document.getElementById('u-name').value;
    const password = document.getElementById('u-pass').value;

    const res = await window.electronAPI.addUser({ username, password, role: 'cashier' });
    if (res.success) {
        closeModal();
        renderSettingsTab('users');
        showToast(currentLocale.common.success, "success");
    } else {
        if (res.error === 'PASSWORD_MATCH_MASTER') {
            showToast(currentLocale.settings.master_password_error, "error");
        } else {
            showToast(currentLocale.common.error + ": " + res.error, "error");
        }
    }
};

window.showChangePasswordModal = (id, username) => {
    const html = `
        <div class="modal-header"><h3>${currentLocale.settings.change_password} - ${username}</h3><button onclick="closeModal()" class="close-btn">&times;</button></div>
        <form onsubmit="saveUserPassword(event, ${id})" class="p-6">
            <div class="input-group">
                <label>${currentLocale.settings.new_password}</label>
                <input type="password" id="u-new-pass" required placeholder="••••">
            </div>
            <button type="submit" class="btn btn-primary w-full mt-8">${currentLocale.common.save}</button>
        </form>
    `;
    const m = document.getElementById('modal-container');
    document.getElementById('modal-content').innerHTML = html;
    m.style.display = 'flex';
};

window.saveUserPassword = async (e, id) => {
    e.preventDefault();
    const newPassword = document.getElementById('u-new-pass').value;

    const res = await window.electronAPI.updateUserPassword({ id, newPassword });
    if (res.success) {
        closeModal();
        showToast(currentLocale.common.success, "success");
    } else {
        if (res.error === 'PASSWORD_MATCH_MASTER') {
            showToast(currentLocale.settings.master_password_error, "error");
        } else {
            showToast(currentLocale.common.error + ": " + res.error, "error");
        }
    }
};

window.deleteUser = async (id) => {
    if (confirm(currentLocale.common.confirm || "Are you sure?")) {
        const res = await window.electronAPI.deleteUser(id);
        if (res.success) {
            renderSettingsTab('users');
            showToast(currentLocale.common.success, "success");
        } else {
            showToast(currentLocale.common.error + ": " + res.error, "error");
        }
    }
};

window.saveAdvancedSettings = async () => {
    const nameEl = document.getElementById('set-name');
    const langEl = document.getElementById('set-lang');
    const themeEl = document.getElementById('set-theme');

    if (!langEl || !themeEl) return;

    const name = nameEl ? nameEl.value : currentSettings.name;
    const lang = langEl.value;
    const theme = themeEl.value;

    try {
        // Save User-Specific Preferences
        await window.electronAPI.saveUserPreference({ userId: currentUser.id, language: lang, theme: theme });

        // Save Global Settings (Master only)
        if (currentUser.role === 'master') {
            await window.electronAPI.saveSetting('name', name);
            await window.electronAPI.saveSetting('language', lang);
            await window.electronAPI.saveSetting('theme', theme);
            currentSettings.name = name;
        }

        currentSettings.language = lang;
        currentSettings.theme = theme;

        // Apply Immediately
        document.documentElement.setAttribute('data-theme', theme);
        currentLocale = await window.electronAPI.getLocale(lang) || {};

        const sideName = document.getElementById('sidebar-store-name');
        if (sideName && currentUser.role === 'master') sideName.textContent = name;

        refreshShellUI();
        showToast(currentLocale.common.success, "success");

        // Re-render current tab instead of full reload
        renderSettings();
    } catch (err) {
        console.error("Save Error:", err);
        showToast("Error saving settings", "error");
    }
};

async function renderAnalytics() {
    const summary = await window.electronAPI.getAnalyticsSummary() || {};
    const bi = await window.electronAPI.getAdvancedAnalytics();
    if (!bi) return;

    const totalSales = summary.totalSales || 0;
    const totalExpenses = summary.totalExpenses || 0;
    const netCash = totalSales - totalExpenses;

    // Calculate Growth %
    const growthVal = bi.growth.previous > 0 ? ((bi.growth.current - bi.growth.previous) / bi.growth.previous * 100).toFixed(1) : 0;
    const growthClass = growthVal >= 0 ? 'status-ok' : 'status-low';

    document.getElementById('view-container').innerHTML = `
        <div class="analytics-view animate-fade-in space-y-6">
            <!-- Row 1: Summary Stats -->
            <div class="grid grid-cols-4 gap-4 mb-6">
                <div class="card glass p-4 border-l-4" style="border-color: var(--primary);">
                    <small class="text-muted font-bold">${currentLocale.analytics.sales.toUpperCase()}</small>
                    <div class="text-2xl font-bold">${totalSales.toLocaleString()}</div>
                    <div class="text-xs mt-2 ${growthClass}">${growthVal >= 0 ? '↑' : '↓'} ${Math.abs(growthVal)}% vs last month</div>
                </div>
                <div class="card glass p-4 border-l-4" style="border-color: #10b981;">
                    <small class="text-muted font-bold">${currentLocale.analytics.net_cash.toUpperCase()}</small>
                    <div class="text-2xl font-bold">${netCash.toLocaleString()}</div>
                </div>
                <div class="card glass p-4 border-l-4" style="border-color: #f59e0b;">
                    <small class="text-muted font-bold">${currentLocale.analytics.stock_value.toUpperCase()}</small>
                    <div class="text-2xl font-bold">${bi.inventoryVal.cost.toLocaleString()}</div>
                </div>
                <div class="card glass p-4 border-l-4" style="border-color: #ef4444;">
                    <small class="text-muted font-bold">${currentLocale.analytics.expenses.toUpperCase()}</small>
                    <div class="text-2xl font-bold">${totalExpenses.toLocaleString()}</div>
                </div>
            </div>

            <!-- Row 2: Charts -->
            <div class="grid grid-cols-2 gap-6 mb-6">
                <div class="card p-6">
                    <h3>📈 ${currentLocale.analytics.top_selling}</h3>
                    <div style="height: 250px;"><canvas id="topProductsChart"></canvas></div>
                </div>
                <div class="card p-6">
                    <h3>🕒 ${currentLocale.analytics.peak_hours}</h3>
                    <div style="height: 250px;"><canvas id="peakHoursChart"></canvas></div>
                </div>
            </div>

            <div class="grid grid-cols-2 gap-6 mb-6">
                <div class="card p-6">
                    <h3>🥧 ${currentLocale.analytics.expense_breakdown}</h3>
                    <div style="height: 250px;"><canvas id="expenseChart"></canvas></div>
                </div>
                <div class="card p-6">
                    <h3>💎 ${currentLocale.analytics.high_margin}</h3>
                    <table class="data-table mt-4">
                        <thead><tr><th>${currentLocale.analytics.product}</th><th>${currentLocale.analytics.margin}</th></tr></thead>
                        <tbody>
                            ${bi.highMargins.map(m => `<tr><td>${m.name}</td><td><span class="status-pill status-ok">${m.margin.toFixed(1)}%</span></td></tr>`).join('')}
                        </tbody>
                    </table>
                </div>
            </div>

            <!-- Row 3: Performance Tables -->
            <div class="grid grid-cols-2 gap-6">
                <div class="card overflow-hidden">
                    <div class="p-4 border-b" style="background: var(--bg-main);"><h3>👥 ${currentLocale.analytics.cashier_performance}</h3></div>
                    <table class="data-table">
                        <thead><tr><th>${currentLocale.analytics.cashier}</th><th>${currentLocale.analytics.orders}</th><th>${currentLocale.analytics.revenue}</th></tr></thead>
                        <tbody id="cashier-stats-body"></tbody>
                    </table>
                </div>
                <div class="card p-6 bg-primary text-white" style="background: var(--primary);">
                    <h3 style="color: white;">💡 ${currentLocale.analytics.insight_title}</h3>
                    <p class="mt-4 opacity-90">${currentLocale.analytics.insight_prefix} <strong>${bi.inventoryVal.retail.toLocaleString()} XAF</strong> ${currentLocale.analytics.insight_suffix} 
                    ${growthVal > 0 ? currentLocale.analytics.insight_growing : currentLocale.analytics.insight_optimizing}</p>
                </div>
            </div>
        </div>`;

    // Render Cashier Performance
    const cashierData = await window.electronAPI.getCashierPerformance() || [];
    document.getElementById('cashier-stats-body').innerHTML = cashierData.map(c => `
        <tr><td><strong>${c.username}</strong></td><td>${c.transactions}</td><td>${c.revenue.toLocaleString()} XAF</td></tr>
    `).join('');

    // --- Chart Implementations ---

    // 1. Top Products Chart
    new Chart(document.getElementById('topProductsChart'), {
        type: 'bar',
        data: {
            labels: bi.topProducts.map(p => p.name),
            datasets: [{
                label: currentLocale.analytics.revenue + ' (XAF)',
                data: bi.topProducts.map(p => p.revenue),
                backgroundColor: 'rgba(79, 70, 229, 0.8)',
                borderRadius: 5
            }]
        },
        options: { responsive: true, maintainAspectRatio: false, indexAxis: 'y' }
    });

    // 2. Peak Hours Chart
    new Chart(document.getElementById('peakHoursChart'), {
        type: 'line',
        data: {
            labels: bi.peakHours.map(h => h.hour + 'h'),
            datasets: [{
                label: currentLocale.analytics.transactions,
                data: bi.peakHours.map(h => h.count),
                borderColor: '#10b981',
                tension: 0.4,
                fill: true,
                backgroundColor: 'rgba(16, 185, 129, 0.1)'
            }]
        },
        options: { responsive: true, maintainAspectRatio: false }
    });

    // 3. Expense Pie Chart
    new Chart(document.getElementById('expenseChart'), {
        type: 'doughnut',
        data: {
            labels: bi.expenseBreakdown.map(e => e.category),
            datasets: [{
                data: bi.expenseBreakdown.map(e => e.total),
                backgroundColor: ['#4f46e5', '#10b981', '#f59e0b', '#ef4444', '#3b82f6', '#8b5cf6']
            }]
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'right' } } }
    });
}


function renderSalesChart(data) {
    const ctx = document.getElementById('salesChart').getContext('2d');
    if (!ctx) return;

    // Clear existing chart if any
    if (window.mySalesChart) window.mySalesChart.destroy();

    const labels = data.map(d => {
        const date = new Date(d.day);
        const locale = currentSettings.language === 'en' ? 'en-US' : 'fr-FR';
        return date.toLocaleDateString(locale, { weekday: 'short', day: 'numeric' });
    });
    const values = data.map(d => d.total);

    window.mySalesChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [{
                label: 'Ventes (XAF)',
                data: values,
                borderColor: '#6366f1',
                backgroundColor: 'rgba(99, 102, 241, 0.1)',
                borderWidth: 3,
                fill: true,
                tension: 0.4,
                pointRadius: 4,
                pointBackgroundColor: '#6366f1'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                y: { beginAtZero: true, grid: { color: 'rgba(0,0,0,0.05)' } },
                x: { grid: { display: false } }
            }
        }
    });
}

async function renderSuppliers() {
    const suppliers = await window.electronAPI.getSuppliers() || [];
    const isMaster = currentUser?.role === 'master';

    document.getElementById('view-container').innerHTML = `
        <div class="suppliers-view animate-fade-in">
            <div class="header-tools">
                <input type="text" id="supplier-search" placeholder="${currentLocale.sales.search}" class="search-input" oninput="filterSuppliers(this.value)">
                ${isMaster ? `<button onclick="showSupplierModal()" class="btn btn-primary">+ ${currentLocale.suppliers.add}</button>` : ''}
            </div>
            <div class="card mt-4 overflow-hidden">
                <table class="data-table">
                    <thead>
                        <tr>
                            <th>${currentLocale.suppliers.name}</th>
                            <th>${currentLocale.suppliers.contact}</th>
                            <th>${currentLocale.suppliers.phone}</th>
                            <th>${currentLocale.suppliers.email}</th>
                            <th>${currentLocale.suppliers.address}</th>
                            ${isMaster ? `<th>${currentLocale.inventory.actions}</th>` : ''}
                        </tr>
                    </thead>
                    <tbody id="suppliers-tbody">
                        ${renderSupplierRows(suppliers, isMaster)}
                    </tbody>
                </table>
            </div>
        </div>`;
}

function renderSupplierRows(suppliers, isMaster) {
    if (suppliers.length === 0) return '<tr><td colspan="6" class="text-center py-8 text-muted">Aucun fournisseur trouvé</td></tr>';
    return suppliers.map(s => `
        <tr>
            <td><strong>${s.name}</strong></td>
            <td>${s.contact_person || '-'}</td>
            <td>${s.phone || '-'}</td>
            <td>${s.email || '-'}</td>
            <td><small>${s.address || '-'}</small></td>
            ${isMaster ? `<td>
                <button onclick="showSupplierModal(${s.id})" class="btn-icon" title="Modifier">EDIT</button>
                <button onclick="deleteSupplier(${s.id})" class="btn-icon" title="Supprimer" style="color: #ef4444;">DELETE</button>
            </td>` : ''}
        </tr>`).join('');
}

window.filterSuppliers = async (val) => {
    const allSuppliers = await window.electronAPI.getSuppliers() || [];
    const filtered = allSuppliers.filter(s =>
        s.name.toLowerCase().includes(val.toLowerCase()) ||
        (s.contact_person && s.contact_person.toLowerCase().includes(val.toLowerCase()))
    );
    const tbody = document.getElementById('suppliers-tbody');
    if (tbody) tbody.innerHTML = renderSupplierRows(filtered, currentUser?.role === 'master');
};

window.showSupplierModal = async (id = null) => {
    let s = { name: '', contact_person: '', phone: '', email: '', address: '' };
    if (id) {
        const all = await window.electronAPI.getSuppliers() || [];
        s = all.find(x => x.id === id) || s;
    }

    const html = `
        <div class="modal-header"><h3>${id ? currentLocale.common.edit : currentLocale.suppliers.add}</h3><button onclick="closeModal()" class="close-btn">&times;</button></div>
        <form onsubmit="saveSupplier(event, ${id})" class="p-6">
            <div class="grid grid-cols-2 gap-4">
                <div class="input-group">
                    <label>${currentLocale.suppliers.name}</label>
                    <input type="text" id="s-name" value="${s.name}" required>
                </div>
                <div class="input-group">
                    <label>${currentLocale.suppliers.contact}</label>
                    <input type="text" id="s-contact" value="${s.contact_person || ''}">
                </div>
                <div class="input-group">
                    <label>${currentLocale.suppliers.phone}</label>
                    <input type="text" id="s-phone" value="${s.phone || ''}">
                </div>
                <div class="input-group">
                    <label>${currentLocale.suppliers.email}</label>
                    <input type="email" id="s-email" value="${s.email || ''}">
                </div>
                <div class="input-group col-span-2">
                    <label>${currentLocale.suppliers.address}</label>
                    <textarea id="s-address" rows="2" class="w-full" style="border-radius: 8px; border: 1px solid var(--border); padding: 0.5rem; background: var(--bg-main); color: var(--text-main);">${s.address || ''}</textarea>
                </div>
            </div>
            <div class="flex gap-4 mt-6">
                <button type="submit" class="btn btn-primary" style="flex: 1;">${currentLocale.common.save}</button>
            </div>
        </form>
    `;
    const m = document.getElementById('modal-container');
    document.getElementById('modal-content').innerHTML = html;
    m.style.display = 'flex';
};

window.saveSupplier = async (e, id) => {
    e.preventDefault();
    const supplier = {
        id,
        name: document.getElementById('s-name').value,
        contact_person: document.getElementById('s-contact').value,
        phone: document.getElementById('s-phone').value,
        email: document.getElementById('s-email').value,
        address: document.getElementById('s-address').value
    };
    const res = await window.electronAPI.saveSupplier(supplier);
    if (res.success) {
        closeModal();
        renderSuppliers();
        showToast("Fournisseur enregistré avec succès!", "success");
    } else {
        alert("Erreur: " + res.error);
    }
};

window.deleteSupplier = async (id) => {
    if (confirm("Supprimer ce fournisseur ? Cette action est irréversible.")) {
        const res = await window.electronAPI.deleteSupplier(id);
        if (res.success) {
            renderSuppliers();
            showToast("Fournisseur supprimé.", "info");
        }
    }
};

async function renderExpenses() {
    const expenses = await window.electronAPI.getExpenses() || [];
    const isMaster = currentUser?.role === 'master';

    document.getElementById('view-container').innerHTML = `
        <div class="expenses-view animate-fade-in">
            <div class="header-tools">
                <input type="text" id="expense-search" placeholder="${currentLocale.sales.search}" class="search-input" oninput="filterExpenses(this.value)">
                ${isMaster ? `<button onclick="showExpenseModal()" class="btn btn-primary">+ ${currentLocale.expenses.add}</button>` : ''}
            </div>
            <div class="card mt-4 overflow-hidden">
                <table class="data-table">
                    <thead>
                        <tr>
                            <th>${currentLocale.expenses.date}</th>
                            <th>${currentLocale.expenses.description}</th>
                            <th>${currentLocale.expenses.category}</th>
                            <th>${currentLocale.expenses.amount}</th>
                            ${isMaster ? `<th>${currentLocale.inventory.actions}</th>` : ''}
                        </tr>
                    </thead>
                    <tbody id="expenses-tbody">
                        ${renderExpenseRows(expenses, isMaster)}
                    </tbody>
                </table>
            </div>
        </div>`;
}

function renderExpenseRows(expenses, isMaster) {
    if (expenses.length === 0) return `<tr><td colspan="5" class="text-center py-8 text-muted">No expenses found</td></tr>`;
    return expenses.map(e => `
        <tr>
            <td>${new Date(e.expense_date).toLocaleDateString()}</td>
            <td><strong>${e.description}</strong></td>
            <td><span class="badge badge-outline">${e.category || 'General'}</span></td>
            <td style="color: #ef4444; font-weight: 600;">-${e.amount.toLocaleString()} XAF</td>
            ${isMaster ? `<td>
                <button onclick="deleteExpense(${e.id})" class="btn-icon" title="${currentLocale.common.delete}" style="color: #ef4444;">DELETE</button>
            </td>` : ''}
        </tr>`).join('');
}

window.filterExpenses = async (val) => {
    const allExpenses = await window.electronAPI.getExpenses() || [];
    const filtered = allExpenses.filter(e =>
        e.description.toLowerCase().includes(val.toLowerCase()) ||
        (e.category && e.category.toLowerCase().includes(val.toLowerCase()))
    );
    const tbody = document.getElementById('expenses-tbody');
    if (tbody) tbody.innerHTML = renderExpenseRows(filtered, currentUser?.role === 'master');
};

window.showExpenseModal = () => {
    const html = `
        <div class="modal-header"><h3>${currentLocale.expenses.add}</h3><button onclick="closeModal()" class="close-btn">&times;</button></div>
        <form onsubmit="saveExpense(event)" class="p-6">
            <div class="input-group mb-4">
                <label>${currentLocale.expenses.description}</label>
                <input type="text" id="e-desc" placeholder="Ex: Rent, Electricity..." required>
            </div>
            <div class="grid grid-cols-2 gap-4">
                <div class="input-group">
                    <label>${currentLocale.expenses.amount} (XAF)</label>
                    <input type="number" id="e-amount" min="1" required>
                </div>
                <div class="input-group">
                    <label>${currentLocale.expenses.category}</label>
                    <select id="e-category" class="w-full" style="border-radius: 8px; border: 1px solid var(--border); padding: 0.5rem; background: var(--bg-main); color: var(--text-main);">
                        <option value="General">General</option>
                        <option value="Rent">Rent</option>
                        <option value="Salaries">Salaries</option>
                        <option value="Stock">Stock</option>
                        <option value="Bills">Bills</option>
                        <option value="Other">Other</option>
                    </select>
                </div>
            </div>
            <button type="submit" class="btn btn-primary w-full mt-6">${currentLocale.common.save}</button>
        </form>
    `;
    const m = document.getElementById('modal-container');
    document.getElementById('modal-content').innerHTML = html;
    m.style.display = 'flex';
};

window.saveExpense = async (e) => {
    e.preventDefault();
    const expense = {
        description: document.getElementById('e-desc').value,
        amount: parseFloat(document.getElementById('e-amount').value),
        category: document.getElementById('e-category').value
    };
    const res = await window.electronAPI.addExpense(expense);
    if (res.success) {
        closeModal();
        renderExpenses();
        showToast("Dépense enregistrée!", "success");
    } else {
        showToast(currentLocale.common.error + ": " + res.error, "error");
    }
};

window.deleteExpense = async (id) => {
    if (confirm("Supprimer cette dépense ?")) {
        const res = await window.electronAPI.deleteExpense(id);
        if (res.success) {
            renderExpenses();
            showToast("Dépense supprimée.", "info");
        }
    }
};

function renderReports() {
    document.getElementById('view-container').innerHTML = `
        <div class="reports-view animate-fade-in">
            <div class="grid grid-cols-3 gap-6">
                <div class="card p-6 text-center hover-scale" style="cursor: pointer;" onclick="showReportOptions('daily')">
                    <div style="font-size: 3rem; margin-bottom: 1rem;">📅</div>
                    <h3>${currentLocale.reports.daily}</h3>
                    <p class="text-muted">${currentLocale.reports.daily} summary.</p>
                </div>
                <div class="card p-6 text-center hover-scale" style="cursor: pointer;" onclick="generateStockReport()">
                    <div style="font-size: 3rem; margin-bottom: 1rem;">📦</div>
                    <h3>${currentLocale.reports.stock}</h3>
                    <p class="text-muted">${currentLocale.reports.stock} status.</p>
                </div>
                <div class="card p-6 text-center hover-scale" style="cursor: pointer;" onclick="showReportOptions('expenses')">
                    <div style="font-size: 3rem; margin-bottom: 1rem;">💸</div>
                    <h3>${currentLocale.reports.expenses}</h3>
                    <p class="text-muted">${currentLocale.reports.expenses} summary.</p>
                </div>
                <div class="card p-6 text-center hover-scale" style="cursor: pointer; grid-column: span 3;" onclick="generateMonthlyReport()">
                    <div style="font-size: 3rem; margin-bottom: 1rem;">📈</div>
                    <h3>${currentLocale.reports.monthly}</h3>
                    <p class="text-muted">${currentLocale.reports.monthly} analysis.</p>
                </div>
            </div>
            
            <div id="report-options" class="card mt-8 p-6 animate-fade-in" style="display: none;">
                <!-- Options will be injected here -->
            </div>
        </div>`;
}

window.showReportOptions = (type) => {
    const container = document.getElementById('report-options');
    container.style.display = 'block';

    if (type === 'daily') {
        container.innerHTML = `
            <h3>${currentLocale.reports.options}: ${currentLocale.reports.daily}</h3>
            <div class="flex gap-4 mt-4 items-center">
                <input type="date" id="report-date" value="${new Date().toISOString().split('T')[0]}" class="search-input">
                <button onclick="generateDailyReport()" class="btn btn-primary">${currentLocale.reports.generate}</button>
            </div>`;
    } else if (type === 'expenses') {
        container.innerHTML = `
            <h3>${currentLocale.reports.options}: ${currentLocale.reports.expenses}</h3>
            <p class="text-muted mt-2">${currentLocale.reports.expenses} summary.</p>
            <button onclick="generateExpenseReport()" class="btn btn-primary mt-4">${currentLocale.reports.generate}</button>`;
    }
};

window.generateDailyReport = async () => {
    const date = document.getElementById('report-date').value;
    const sales = await window.electronAPI.getDailySales(date);
    if (!sales || sales.length === 0) return showToast(currentLocale.common.error + ": No sales found for this date.", "error");

    const doc = new jspdf.jsPDF();
    doc.setFontSize(18);
    doc.text(`${currentLocale.reports.daily} - ${date}`, 14, 20);
    doc.setFontSize(10);
    doc.text(`${currentLocale.receipt.date}: ${new Date().toLocaleString()}`, 14, 28);

    const tableData = sales.map(s => [s.id, new Date(s.sale_date).toLocaleTimeString(), s.cashier_name || 'Admin', s.total_amount.toLocaleString() + ' XAF']);

    doc.autoTable({
        startY: 35,
        head: [['ID', currentLocale.receipt.date, currentLocale.sales.cashier, currentLocale.sales.total]],
        body: tableData,
        foot: [['', '', 'TOTAL:', sales.reduce((sum, s) => sum + s.total_amount, 0).toLocaleString() + ' XAF']],
        theme: 'striped'
    });

    const pdfBuffer = doc.output('arraybuffer');
    const filePath = await window.electronAPI.saveReceipt(`Daily_Report_${date}`, pdfBuffer);
    if (filePath) window.electronAPI.openFile(filePath);
};

window.generateStockReport = async () => {
    const products = await window.electronAPI.getProducts() || [];
    const doc = new jspdf.jsPDF();
    doc.setFontSize(18);
    doc.setTextColor(79, 70, 229);
    doc.text(currentLocale.reports.stock.toUpperCase(), 105, 20, { align: 'center' });

    doc.setFontSize(10);
    doc.setTextColor(100);
    doc.text(`${currentLocale.settings.shop}: ${currentSettings.name}`, 14, 30);
    doc.text(`${currentLocale.receipt.date}: ${new Date().toLocaleString()}`, 14, 35);

    const body = products.map(p => {
        let status = currentLocale.inventory.in_stock;
        if (p.quantity === 0) status = currentLocale.inventory.out_of_stock;
        else if (p.quantity <= p.low_stock_threshold) status = currentLocale.inventory.low_stock_pill;
        return [p.name, p.category_name || currentLocale.receipt.unknown, p.quantity, p.selling_price.toLocaleString(), status];
    });

    doc.autoTable({
        startY: 45,
        head: [[currentLocale.inventory.name, currentLocale.inventory.category, 'Qty', currentLocale.inventory.price, 'Status']],
        body: body,
        headStyles: { fillColor: [79, 70, 229] },
        didParseCell: (data) => {
            if (data.column.index === 4) {
                if (data.cell.raw === currentLocale.inventory.out_of_stock) data.cell.styles.textColor = [239, 68, 68];
                if (data.cell.raw === currentLocale.inventory.low_stock_pill) data.cell.styles.textColor = [245, 158, 11];
            }
        }
    });

    const pdfBuffer = doc.output('arraybuffer');
    const filePath = await window.electronAPI.saveReceipt(`Stock_Report`, pdfBuffer);
    if (filePath) window.electronAPI.openFile(filePath);
};

window.generateExpenseReport = async () => {
    const expenses = await window.electronAPI.getExpenses();
    const doc = new jspdf.jsPDF();
    doc.setFontSize(18);
    doc.text(currentLocale.reports.expenses, 14, 20);

    const tableData = expenses.map(e => [
        new Date(e.expense_date).toLocaleDateString(),
        e.description,
        e.category || 'General',
        e.amount.toLocaleString() + ' XAF'
    ]);

    doc.autoTable({
        startY: 35,
        head: [[currentLocale.expenses.date, currentLocale.expenses.description, currentLocale.expenses.category, currentLocale.expenses.amount]],
        body: tableData,
        foot: [['', '', 'TOTAL:', expenses.reduce((sum, e) => sum + e.amount, 0).toLocaleString() + ' XAF']],
        theme: 'grid'
    });

    const pdfBuffer = doc.output('arraybuffer');
    const filePath = await window.electronAPI.saveReceipt(`Expense_Report`, pdfBuffer);
    if (filePath) window.electronAPI.openFile(filePath);
};

window.generateMonthlyReport = async () => {
    const data = await window.electronAPI.getMonthlyReportData();
    if (!data) return alert(currentLocale.common.error);

    const doc = new jspdf.jsPDF();
    doc.setFontSize(22);
    doc.setTextColor(79, 70, 229);
    doc.text(currentLocale.reports.monthly.toUpperCase(), 105, 25, { align: 'center' });

    doc.setDrawColor(200);
    doc.line(20, 35, 190, 35);

    doc.setFontSize(12);
    doc.setTextColor(100);
    doc.text(`${currentLocale.settings.shop}: ${currentSettings.name}`, 20, 45);
    doc.text(`${currentLocale.reports.period}: ${data.period}`, 20, 52);
    doc.text(`${currentLocale.receipt.date}: ${new Date().toLocaleString()}`, 20, 59);

    // Summary Boxes
    doc.setFillColor(245, 247, 250);
    doc.roundedRect(20, 70, 80, 40, 3, 3, 'F');
    doc.roundedRect(110, 70, 80, 40, 3, 3, 'F');

    doc.setTextColor(0);
    doc.setFontSize(10);
    doc.text(currentLocale.analytics.sales.toUpperCase(), 25, 80);
    doc.setFontSize(16);
    doc.text(`${data.totalSales.toLocaleString()} XAF`, 25, 95);

    doc.setFontSize(10);
    doc.text(currentLocale.analytics.profit.toUpperCase(), 115, 80);
    doc.setFontSize(16);
    doc.setTextColor(16, 185, 129);
    doc.text(`${data.netProfit.toLocaleString()} XAF`, 115, 95);

    // Details Table
    doc.autoTable({
        startY: 120,
        head: [[currentLocale.reports.indicator, currentLocale.reports.value]],
        body: [
            [currentLocale.analytics.transactions, data.transactionCount],
            [currentLocale.analytics.expenses, `${data.totalExpenses.toLocaleString()} XAF`],
            [currentLocale.reports.top_category, data.topCategory ? data.topCategory.name : 'N/A'],
            [currentLocale.reports.margin, `${((data.netProfit / (data.totalSales || 1)) * 100).toFixed(1)}%`]
        ],
        theme: 'striped',
        headStyles: { fillColor: [79, 70, 229] }
    });

    const pdfBuffer = doc.output('arraybuffer');
    const filePath = await window.electronAPI.saveReceipt(`Bilan_Mensuel_${new Date().toISOString().split('T')[0]}`, pdfBuffer);

    if (filePath) {
        window.electronAPI.openFile(filePath);
        // Update last report date
        const now = Date.now();
        await window.electronAPI.saveSetting('last_monthly_report', now.toString());
        currentSettings.last_monthly_report = now.toString();
        showToast(currentLocale.common.success, "success");
    }
};

async function checkMonthlyReport() {
    const lastReportDate = currentSettings.last_monthly_report || 0;
    const thirtyDaysInMs = 30 * 24 * 60 * 60 * 1000;
    const now = Date.now();

    if (now - lastReportDate >= thirtyDaysInMs) {
        setTimeout(() => {
            addNotification({
                id: 'monthly-report-alert',
                title: "📈 Bilan Mensuel Prêt",
                message: "Il est temps de générer votre rapport des 30 derniers jours.",
                supplierName: "Système BI",
                supplierId: null
            });
        }, 2000);
    }
}


function setupEventListeners() {
    const f = document.getElementById('login-form');
    if (f) f.onsubmit = async (e) => {
        e.preventDefault();
        const pass = document.getElementById('password').value;
        const err = document.getElementById('login-error');
        err.style.display = 'none';

        try {
            const res = await window.electronAPI.login({ password: pass });
            if (res.success) {
                currentUser = res.user;
                // Apply Per-User Preferences
                if (currentUser.preferred_language) currentSettings.language = currentUser.preferred_language;
                if (currentUser.preferred_theme) currentSettings.theme = currentUser.preferred_theme;

                currentLocale = await window.electronAPI.getLocale(currentSettings.language) || {};
                document.documentElement.setAttribute('data-theme', currentSettings.theme);

                document.getElementById('password').value = '';
                showScreen('app-shell');
                await switchView('sales');
                showToast(`${currentLocale.common.success}, ${currentUser.username}!`, 'success');
            } else {
                err.textContent = res.error;
                err.style.display = 'block';
            }
        } catch (e) {
            err.textContent = "Erreur de connexion.";
            err.style.display = 'block';
        }
    };
    document.querySelectorAll('.nav-item').forEach(i => i.onclick = () => switchView(i.dataset.view));
    const lo = document.getElementById('btn-logout');
    if (lo) lo.onclick = () => {
        currentUser = null;
        cart = [];
        document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));
        closeModal();
        showScreen('login-screen');
    };

    // Notification Bell
    const btnNotif = document.getElementById('btn-notifications');
    if (btnNotif) btnNotif.onclick = (e) => {
        e.stopPropagation();
        const dropdown = document.getElementById('notif-dropdown');
        if (dropdown) dropdown.style.display = dropdown.style.display === 'none' ? 'block' : 'none';
    };

    document.addEventListener('click', (e) => {
        // Close Notification Dropdown if clicking outside
        const dropdown = document.getElementById('notif-dropdown');
        if (dropdown && !dropdown.contains(e.target) && e.target.id !== 'btn-notifications') {
            dropdown.style.display = 'none';
        }
    });
    const dropdown = document.getElementById('notif-dropdown');
    if (dropdown) dropdown.onclick = (e) => e.stopPropagation();
}

window.showProductModal = async (id = null) => {
    let p = { name: '', category_name: '', selling_price: 0, cost_price: 0, quantity: 0, low_stock_threshold: 5, supplier_id: null };
    if (id) {
        const products = await window.electronAPI.getProducts();
        p = products.find(x => x.id === id) || p;
    }
    const suppliers = await window.electronAPI.getSuppliers() || [];

    const html = `
        <div class="modal-header"><h3>${id ? currentLocale.common.edit : currentLocale.inventory.add}</h3><button onclick="closeModal()" class="close-btn">&times;</button></div>
        <form onsubmit="saveProduct(event, ${id})" class="p-6">
            <div class="grid grid-cols-2 gap-4">
                <div class="input-group col-span-2">
                    <label>${currentLocale.inventory.name}</label>
                    <input type="text" id="m-name" value="${p.name}" required>
                </div>
                <div class="input-group">
                    <label>${currentLocale.inventory.category}</label>
                    <input type="text" id="m-category" value="${p.category_name || ''}" list="categories-list">
                </div>
                <div class="input-group">
                    <label>${currentLocale.inventory.threshold}</label>
                    <input type="number" id="m-threshold" value="${p.low_stock_threshold}" min="1">
                </div>
                <div class="input-group">
                    <label>${currentLocale.inventory.cost} (XAF)</label>
                    <input type="number" id="m-cost" value="${p.cost_price}" min="0">
                </div>
                <div class="input-group">
                    <label>${currentLocale.inventory.selling} (XAF)</label>
                    <input type="number" id="m-price" value="${p.selling_price}" min="0" required>
                </div>
                <div class="input-group col-span-2">
                    <label>${currentLocale.inventory.available_stock}</label>
                    <input type="number" id="m-qty" value="${p.quantity}" min="0" required>
                </div>
                <div class="input-group col-span-2">
                    <label>${currentLocale.suppliers.title}</label>
                    <select id="m-supplier" class="w-full">
                        <option value="">-- Aucun --</option>
                        ${suppliers.map(s => `<option value="${s.id}" ${p.supplier_id === s.id ? 'selected' : ''}>${s.name}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div class="flex gap-4 mt-6">
                ${id ? `<button type="button" onclick="deleteProduct(${id})" class="btn" style="background: #ef4444; color: white; flex: 1;">${currentLocale.common.delete}</button>` : ''}
                <button type="submit" class="btn btn-primary" style="flex: 2;">${currentLocale.common.save}</button>
            </div>
        </form>
    `;
    const m = document.getElementById('modal-container');
    document.getElementById('modal-content').innerHTML = html;
    m.style.display = 'flex';

    // Force focus
    setTimeout(() => {
        const nameInput = document.getElementById('m-name');
        if (nameInput) nameInput.focus();
    }, 50);
};

window.saveProduct = async (e, id) => {
    e.preventDefault();
    const product = {
        id,
        name: document.getElementById('m-name').value,
        category_name: document.getElementById('m-category').value,
        cost_price: parseFloat(document.getElementById('m-cost').value) || 0,
        selling_price: parseFloat(document.getElementById('m-price').value) || 0,
        quantity: parseInt(document.getElementById('m-qty').value) || 0,
        low_stock_threshold: parseInt(document.getElementById('m-threshold').value) || 5,
        supplier_id: document.getElementById('m-supplier')?.value || null
    };
    const res = await window.electronAPI.saveProduct(product);
    if (res.success) {
        closeModal();
        renderInventory();
    } else {
        showToast(currentLocale.common.error + ": " + res.error, "error");
    }
};

window.deleteProduct = async (id) => {
    if (confirm(currentLocale.common.confirm_delete_product || "Delete this product?")) {
        const res = await window.electronAPI.deleteProduct(id);
        if (res.success) {
            closeModal();
            renderInventory();
        }
    }
};

window.closeModal = () => {
    const m = document.getElementById('modal-container');
    if (m) {
        m.style.display = 'none';
        document.getElementById('modal-content').innerHTML = '';
    }
};
window.saveStoreInfo = async () => { const n = document.getElementById('set-name').value; await window.electronAPI.saveSetting('name', n); currentSettings.name = n; document.getElementById('sidebar-store-name').textContent = n; showToast(currentLocale.common.success, 'success'); };

window.showQuantityModal = (p) => {
    const html = `
        <div class="modal-header"><h3>${currentLocale.sales.qty_to_add}: ${p.name}</h3><button onclick="closeModal()" class="close-btn">&times;</button></div>
        <div class="p-4">
            <p class="mb-4">${currentLocale.inventory.available_stock}: <strong>${p.quantity}</strong></p>
            <input type="number" id="q-input" value="1" min="1" max="${p.quantity}" class="search-input w-full mb-4" autofocus>
            <button onclick="confirmQuantity(${JSON.stringify(p).replace(/"/g, '&quot;')})" class="btn btn-primary w-full">${currentLocale.sales.add_to_cart}</button>
        </div>`;
    const m = document.getElementById('modal-container');
    document.getElementById('modal-content').innerHTML = html;
    m.style.display = 'flex';
    setTimeout(() => document.getElementById('q-input').focus(), 50);
};

window.confirmQuantity = (p) => {
    const qty = parseInt(document.getElementById('q-input').value);
    if (qty > 0) {
        addToCart(p, qty);
        closeModal();
    }
};

// --- Notification Center ---
window.addNotification = (notif) => {
    notifications.unshift(notif);
    updateNotifUI();
    showToast(`🔔 ${notif.title}`, 'warning');
};

window.updateNotifUI = () => {
    const badge = document.getElementById('notif-badge');
    const list = document.getElementById('notif-list');

    if (notifications.length > 0) {
        badge.style.display = 'block';
        badge.textContent = notifications.length;
        list.innerHTML = notifications.map(n => `
            <div class="card p-3 mb-2 animate-fade-in" style="cursor: pointer; border-left: 4px solid var(--primary); background: var(--bg-main);" onclick="treatNotification(${n.id})">
                <div style="display: flex; justify-content: space-between; align-items: start;">
                    <strong style="font-size: 0.9rem;">${n.title}</strong>
                    <button onclick="dismissNotif(event, ${n.id})" class="btn-ghost" style="padding: 0 4px;">&times;</button>
                </div>
                <p style="margin: 4px 0; font-size: 0.85rem; color: var(--text-muted);">${n.message}</p>
                <small style="color: var(--primary); font-weight: bold;">${currentLocale.notifications.supplier}: ${n.supplierName}</small>
                <div style="margin-top: 4px; font-size: 0.75rem; text-align: right; color: var(--text-muted);">${currentLocale.notifications.click_to_order}</div>
            </div>
        `).join('');
    } else {
        badge.style.display = 'none';
        list.innerHTML = `<p class="text-muted text-center py-4">${currentLocale.notifications.no_alerts}</p>`;
    }
};

window.dismissNotif = (e, id) => {
    e.stopPropagation();
    notifications = notifications.filter(n => n.id !== id);
    updateNotifUI();
};

window.clearNotifications = () => {
    notifications = [];
    updateNotifUI();
};

window.treatNotification = async (id) => {
    const notif = notifications.find(n => n.id === id);
    if (!notif) return;

    if (id === 'monthly-report-alert' || notif.id === 'monthly-report-alert') {
        await generateMonthlyReport();
        notifications = notifications.filter(n => n.id !== id && n.id !== 'monthly-report-alert');
        updateNotifUI();
        const dropdown = document.getElementById('notif-dropdown');
        if (dropdown) dropdown.style.display = 'none';
        return;
    }

    if (notif.supplierId) {
        await switchView('suppliers');
        const searchInput = document.getElementById('supplier-search');
        if (searchInput) {
            searchInput.value = notif.supplierName;
            filterSuppliers(notif.supplierName);
        }
        notifications = notifications.filter(n => n.id !== id);
        updateNotifUI();
        const dropdown = document.getElementById('notif-dropdown');
        if (dropdown) dropdown.style.display = 'none';
    }
};

init();
