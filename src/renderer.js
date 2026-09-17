// --- Global State ---
let currentLocale = {};
let currentSettings = { name: 'Store', language: 'fr', theme: 'light', currency: 'XAF' };
let currentUser = null;
let cart = [];
let allProducts = [];
let isInitialized = false;
let notifications = [];
let idleTimer = null;
let idleTimeLimit = 3 * 60 * 1000; // Default 3 mins


// --- Persistence ---
const saveCart = () => localStorage.setItem('store_cart', JSON.stringify(cart));
const loadCart = () => { try { const s = localStorage.getItem('store_cart'); if (s) cart = JSON.parse(s); } catch (e) { } };
const saveNotifications = () => localStorage.setItem('store_notifications', JSON.stringify(notifications));
const loadNotifications = () => { try { const s = localStorage.getItem('store_notifications'); if (s) notifications = JSON.parse(s); } catch (e) { } };

function getJsPDF() {
    const lib = window.jspdf;
    if (!lib || typeof lib.jsPDF !== 'function') {
        throw new Error('PDF Engine not loaded.');
    }
    return lib.jsPDF;
}

function createPdfDoc(options) {
    return options ? new (getJsPDF())(options) : new (getJsPDF())();
}

function pdfOutputBuffer(doc) {
    return doc.output('arraybuffer');
}

// jsPDF built-in fonts only support WinAnsi — locale separators (e.g. U+202F) render as gibberish.
function formatPdfNumber(value) {
    const n = Math.round(Number(value) || 0);
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function formatPdfAmount(value, currency) {
    const cur = currency ?? currentSettings.currency ?? 'XAF';
    return `${formatPdfNumber(value)} ${cur}`;
}

function formatPdfDateTime(value) {
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return 'N/A';
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatPdfDate(value) {
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return 'N/A';
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function formatPdfTime(value) {
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return 'N/A';
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// --- Barcode Utilities ---
function generateBarcodeDataUrl(text, options = {}) {
    if (!text || typeof window.JsBarcode !== 'function') return null;
    try {
        const canvas = document.createElement('canvas');
        window.JsBarcode(canvas, String(text), {
            format: options.format || "CODE128",
            lineColor: options.lineColor || "#000000",
            width: options.width || 2,
            height: options.height || 40,
            displayValue: options.displayValue !== undefined ? options.displayValue : true,
            fontSize: options.fontSize || 12,
            font: "monospace",
            textMargin: 2,
            margin: options.margin || 8,
            background: "#ffffff"
        });
        return canvas.toDataURL('image/png');
    } catch (err) {
        console.error("Barcode generation error:", err);
        return null;
    }
}

function generateRandomBarcodeString() {
    // Generate a 12-digit EAN-style barcode string starting with 200 (internal store prefix)
    const randomDigits = Math.floor(100000000 + Math.random() * 900000000).toString();
    return `200${randomDigits}`;
}

function playScanBeep() {
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1400, ctx.currentTime);
        gain.gain.setValueAtTime(0.12, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.08);
    } catch (e) { }
}

const EMPTY_ANALYTICS = {
    growth: { current: 0, previous: 0 },
    topProducts: [],
    peakHours: [],
    expenseBreakdown: [],
    inventoryVal: { cost: 0, retail: 0 },
    highMargins: []
};

// --- Init ---
async function init() {
    try {
        currentSettings = await window.electronAPI.getSettings() || currentSettings;
        if (currentSettings.idle_timeout) idleTimeLimit = parseInt(currentSettings.idle_timeout);

        document.documentElement.setAttribute('data-theme', currentSettings.theme);

        currentLocale = await window.electronAPI.getLocale(currentSettings.language) || {};

        loadCart();
        loadNotifications();

        const status = await window.electronAPI.checkAppStatus();
        const uuidInput = document.getElementById('setup-uuid');
        if (uuidInput) uuidInput.value = status.machineId;

        if (!status.isActivated || !status.hasMaster || status.isExpired) {
            showScreen('setup-screen');
            const step1 = document.getElementById('setup-step-1');
            const step2 = document.getElementById('setup-step-2');

            if (!status.isActivated || status.isExpired) {
                step1.style.display = 'block';
                step2.style.display = 'none';

                if (status.isExpired) {
                    const title = step1.querySelector('h1');
                    const msg = step1.querySelector('p');
                    if (title) title.textContent = currentLocale.settings?.expired_title || "LICENCE EXPIRÉE";
                    if (msg) msg.innerHTML = `
                        ${currentLocale.settings?.expired_msg || "Votre licence a expiré."}
                        <div class="mt-6 p-4" style="background: var(--bg-main); border-radius: 12px; border: 1px solid var(--border);">
                            <p class="mb-4" style="font-weight: bold; color: var(--primary); text-transform: uppercase; letter-spacing: 0.5px;">Renouvellement / Support</p>
                            <div style="display: flex; flex-direction: column; gap: 12px; align-items: flex-start; margin-left: 20px;">
                                <div style="display: flex; align-items: center; gap: 12px;">
                                    <div style="width: 32px; height: 32px; background: #ff7900; border-radius: 6px; display: flex; align-items: center; justify-content: center; font-weight: 900; color: white; font-size: 0.6rem;">ORANGE</div>
                                    <a href="tel:+237655520270" style="text-decoration: none; color: var(--text-main); font-weight: 600; font-family: 'Outfit'; font-size: 1rem;">+237 655 520 270</a>
                                </div>
                                <div style="display: flex; align-items: center; gap: 12px;">
                                    <div style="width: 32px; height: 32px; background: #ffcc00; border: 2px solid #004f9f; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: 900; color: #004f9f; font-size: 0.7rem;">MTN</div>
                                    <a href="tel:+237650566676" style="text-decoration: none; color: var(--text-main); font-weight: 600; font-family: 'Outfit'; font-size: 1rem;">+237 650 566 676</a>
                                </div>
                                <div style="display: flex; align-items: center; gap: 12px;">
                                    <a href="https://wa.me/237655520270" target="_blank" style="text-decoration: none; display: flex; align-items: center; gap: 12px;">
                                        <div style="width: 32px; height: 32px; background: #25d366; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: white; font-size: 1.2rem;"></div>

                                        <span style="color: var(--text-main); font-weight: 600;">WhatsApp Support</span>
                                    </a>
                                </div>
                            </div>
                            <div class="mt-4 pt-3" style="border-top: 1px dashed var(--border); font-size: 0.85rem; font-weight: 600; color: var(--text-muted);">
                                storemanagersupport@gmail.com

                            </div>
                        </div>
                    `;
                }
            } else {
                // Activated but no master
                step1.style.display = 'none';
                step2.style.display = 'block';
            }
        }
        else {
            showScreen('login-screen');
            if (status.daysLeft !== null && status.daysLeft > 0 && status.daysLeft <= 10) {
                const warnMsg = (currentLocale.settings?.expiry_warning || "La licence expire dans {days} jours.").replace('{days}', status.daysLeft);
                showToast(warnMsg, 'warning');
            }
        }


        if (!isInitialized) {
            // Security Lock Listener
            window.electronAPI.onSecurityLock((reason) => {
                document.getElementById('security-reason').textContent = reason;
                document.getElementById('security-overlay').style.display = 'flex';
            });

            setupEventListeners();
            setupIdleLogout();
            checkMonthlyReport();
            setupBackupReminder();
            startLicenseChecker();
            isInitialized = true;
        }
        refreshShellUI();
    } catch (e) { console.error("Init Failure:", e); showScreen('login-screen'); }
}


let licenseCheckInterval = null;
function startLicenseChecker() {
    if (licenseCheckInterval) clearInterval(licenseCheckInterval);
    licenseCheckInterval = setInterval(async () => {
        const status = await window.electronAPI.checkAppStatus();
        if (status.isExpired) {
            init(); // This will trigger the setup-screen with Expired message
        }
    }, 30000); // Check every 30 seconds
}

function updateLicenseDisplay(status) {
    const msg = document.getElementById('setup-message');
    if (msg) {
        if (status.isExpired) {
            msg.innerHTML = `<div class="alert alert-error"><h3>Licence Expirée</h3><p>Votre accès a expiré le <b>${status.expiryDate || ''}</b>. Veuillez contacter le support pour renouveler.</p></div>`;

        } else {
            msg.innerHTML = '';
        }
    }
}

function setupIdleLogout() {
    if (window.idleListenersAdded) return;

    const resetTimer = () => {
        if (idleTimer) clearTimeout(idleTimer);
        if (currentUser) {
            idleTimer = setTimeout(async () => {
                if (!currentUser) return; // Guard against manual logout in the meantime
                const status = await window.electronAPI.checkAppStatus();
                if (status.isActivated && !status.isExpired) {
                    showToast(currentLocale.settings?.idle_logout_msg || "Déconnexion pour inactivité", "info");
                    currentUser = null;
                    init();
                }
            }, idleTimeLimit);
        }
    };

    window.addEventListener('mousemove', resetTimer);
    window.addEventListener('keydown', resetTimer);
    window.addEventListener('click', resetTimer);
    window.addEventListener('touchstart', resetTimer);
    window.idleListenersAdded = true;
}

let backupInterval = null;
function setupBackupReminder() {
    if (backupInterval) clearInterval(backupInterval);
    // Check every 3 hours of app uptime
    backupInterval = setInterval(() => {
        if (currentUser && currentUser.role === 'master') {
            addNotification({
                id: 'backup-reminder-' + Date.now(),
                title: currentLocale.settings.backup || "Sauvegarde",
                message: currentLocale.settings.backup_reminder || "N'oubliez pas de sauvegarder vos données !"
            });
        }
    }, 3 * 60 * 60 * 1000);
}


function refreshShellUI() {
    const sideName = document.getElementById('sidebar-store-name');
    const loginName = document.getElementById('login-store-name');
    const storeTitle = currentSettings.name || "DIYEN'S";
    if (sideName) sideName.textContent = storeTitle;
    if (loginName) loginName.textContent = storeTitle;

    if (!currentLocale || !currentLocale.nav) return;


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
    if (btnLogout) btnLogout.innerHTML = `<span></span> ${currentLocale.nav.logout}`;


    const shopLabel = document.querySelector('label[for="set-name"]');
    if (shopLabel) shopLabel.textContent = currentLocale.settings.shop_name;
}

function showScreen(id) {
    ['setup-screen', 'login-screen', 'app-shell'].forEach(s => {
        const el = document.getElementById(s);
        if (el) el.style.display = (s === id) ? 'flex' : 'none';
    });

    if (id === 'setup-screen') {
        const container = document.getElementById('setup-step-1');
        if (container && !container.querySelector('.support-card')) {
            const support = document.createElement('div');
            support.className = 'support-card mt-6 pt-4';
            support.style = 'border-top: 1px dashed var(--border); text-align: center;';
            support.innerHTML = `
                <p class="text-muted mb-4" style="font-size: 0.85rem; font-weight: 700; letter-spacing: 1px;">CONTACT SUPPORT</p>
                <div style="display: flex; flex-direction: column; gap: 12px; align-items: center;">
                    <div style="display: flex; align-items: center; gap: 15px; background: var(--bg-main); padding: 8px 16px; border-radius: 50px; border: 1px solid var(--border); width: 100%; max-width: 280px;">
                        <div style="min-width: 32px; height: 32px; background: #ff7900; border-radius: 6px; display: flex; align-items: center; justify-content: center; font-weight: 900; color: white; font-size: 0.5rem;">ORANGE</div>
                        <a href="tel:+237655520270" style="text-decoration: none; color: var(--text-main); font-weight: 600; font-family: 'Outfit'; font-size: 0.95rem;">+237 655 520 270</a>
                    </div>
                    <div style="display: flex; align-items: center; gap: 15px; background: var(--bg-main); padding: 8px 16px; border-radius: 50px; border: 1px solid var(--border); width: 100%; max-width: 280px;">
                        <div style="min-width: 32px; height: 32px; background: #ffcc00; border: 2px solid #004f9f; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: 900; color: #004f9f; font-size: 0.6rem;">MTN</div>
                        <a href="tel:+237650566676" style="text-decoration: none; color: var(--text-main); font-weight: 600; font-family: 'Outfit'; font-size: 0.95rem;">+237 650 566 676</a>
                    </div>
                </div>
            `;
            container.appendChild(support);
        }
    }

    // Auto-focus the password field when login screen appears
    if (id === 'login-screen') {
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
        else if (viewId === 'settings') await renderSettings();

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
        <div class="sales-tabs"><button class="sales-tab-btn active" id="tab-pos">${currentLocale.sales.title}</button><button class="sales-tab-btn" id="tab-history">${currentLocale.sales.history}</button></div>

        <div id="sales-content" class="mt-4"></div>`;
    document.getElementById('tab-pos').onclick = async () => { await renderPOS(); document.getElementById('tab-pos').classList.add('active'); document.getElementById('tab-history').classList.remove('active'); };
    document.getElementById('tab-history').onclick = async () => { await renderSalesHistory(); document.getElementById('tab-history').classList.add('active'); document.getElementById('tab-pos').classList.remove('active'); };
    await renderPOS();
}

let currentPOSCategory = 'ALL';
let currentPOSSearch = '';

async function renderPOS() {
    allProducts = await window.electronAPI.getProducts() || [];
    currentPOSCategory = 'ALL';
    currentPOSSearch = '';
    const content = document.getElementById('sales-content');
    if (!content) return;

    // Extract unique categories from products
    const categoriesSet = new Set();
    allProducts.forEach(p => {
        if (p.category_name && p.category_name.trim()) {
            categoriesSet.add(p.category_name.trim());
        }
    });
    const categories = Array.from(categoriesSet).sort();

    const categoryPillsHtml = `
        <div class="category-pills-bar" id="pos-category-pills">
            <button class="category-pill active" onclick="filterPOSByCategory('ALL', this)">${currentLocale.common?.all || 'Tous'}</button>
            ${categories.map(c => `<button class="category-pill" onclick="filterPOSByCategory('${c.replace(/'/g, "\\'")}', this)">${c}</button>`).join('')}
        </div>
    `;

    content.innerHTML = `
        <div class="sales-layout animate-fade-in">
            <div class="products-section card">
                <div class="header-tools mb-3" style="display: flex; gap: 8px; align-items: center;">
                    <div style="position: relative; flex: 1;">
                        <input type="text" id="pos-search" placeholder="${currentLocale.inventory?.scan_barcode || currentLocale.sales?.search || 'Scanner ou rechercher un produit...'}" class="search-input" style="width: 100%; padding-left: 36px;" oninput="filterPOSBySearch(this.value)" onkeydown="handlePOSSearchKeyDown(event)">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--text-tertiary); pointer-events: none;">
                            <path d="M3 5v14M8 5v14M12 5v14M17 5v14M21 5v14"/>
                        </svg>
                    </div>
                </div>
                ${categoryPillsHtml}
                <div class="products-grid" id="pos-grid"></div>
            </div>
            <div class="cart-section card">
                <h3>${currentLocale.sales?.cart || 'Panier'}</h3>
                <div id="cart-list" class="cart-items"></div>
                <div class="cart-total">${currentLocale.sales?.total || 'Total'}: <span id="cart-total-value">0 ${currentSettings.currency || 'XAF'}</span></div>
                <button id="btn-checkout" class="btn btn-primary w-full" onclick="checkout()" disabled>${currentLocale.sales?.checkout || 'Valider la Vente'}</button>
            </div>
        </div>`;
    displayProducts(allProducts);
    updateCartUI();
    updateNotifUI();

    setTimeout(() => {
        const searchInput = document.getElementById('pos-search');
        if (searchInput) searchInput.focus();
    }, 50);
}

function displayProducts(products) {
    const grid = document.getElementById('pos-grid');
    if (!grid) return;
    grid.innerHTML = '';
    if (!products || products.length === 0) {
        grid.innerHTML = `<div class="text-muted text-center py-8 col-span-2" style="grid-column: 1 / -1;">Aucun produit trouvé</div>`;
        return;
    }
    products.forEach(p => {
        const card = document.createElement('div');
        card.className = 'product-card';
        card.style.cursor = 'pointer';
        card.innerHTML = `
            <h3>${p.name}</h3>
            <p class="product-price">${(p.selling_price || 0).toLocaleString()} ${currentSettings.currency || 'XAF'}</p>
            <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 6px; font-size: 0.8rem;">
                <small class="product-stock" style="color: ${p.quantity === 0 ? 'var(--danger)' : 'inherit'}; font-weight: 500;">Stock: ${p.quantity}</small>
                ${p.barcode ? `<span style="font-family: monospace; color: var(--text-tertiary); background: var(--bg-hover); padding: 1px 5px; border-radius: 4px; font-size: 0.72rem;">#${p.barcode}</span>` : ''}
            </div>
        `;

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

window.filterPOSByCategory = (cat, btn) => {
    currentPOSCategory = cat;
    const pills = document.querySelectorAll('#pos-category-pills .category-pill');
    pills.forEach(p => p.classList.remove('active'));
    if (btn) btn.classList.add('active');
    applyPOSFilters();
};

window.filterPOSBySearch = (val) => {
    currentPOSSearch = val;
    applyPOSFilters();
};

window.handlePOSSearchKeyDown = (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        const val = (e.target.value || '').trim();
        if (!val) return;

        // 1. Exact barcode match
        let match = allProducts.find(p => p.barcode && p.barcode.toLowerCase() === val.toLowerCase());
        // 2. Exact ID match
        if (!match && /^\d+$/.test(val)) {
            match = allProducts.find(p => p.id === parseInt(val, 10));
        }
        // 3. Exact Name match
        if (!match) {
            match = allProducts.find(p => p.name && p.name.toLowerCase() === val.toLowerCase());
        }
        // 4. Single filtered result match
        if (!match) {
            const q = val.toLowerCase();
            const filtered = allProducts.filter(p => {
                const matchesCategory = (currentPOSCategory === 'ALL') || (p.category_name === currentPOSCategory);
                const matchesSearch = (p.name && p.name.toLowerCase().includes(q)) || (p.barcode && p.barcode.toLowerCase().includes(q));
                return matchesCategory && matchesSearch;
            });
            if (filtered.length === 1) {
                match = filtered[0];
            }
        }

        if (match) {
            addToCart(match, 1);
            playScanBeep();
            showToast(`${currentLocale.sales?.barcode_scanned || 'Produit ajouté :'} ${match.name}`, 'success');
            e.target.value = '';
            currentPOSSearch = '';
            applyPOSFilters();
        } else {
            showToast(`${currentLocale.sales?.barcode_not_found || 'Aucun produit trouvé :'} ${val}`, 'warning');
        }
    }
};

window.filterPOS = window.filterPOSBySearch;

function applyPOSFilters() {
    const q = (currentPOSSearch || '').toLowerCase().trim();
    const filtered = allProducts.filter(p => {
        const matchesCategory = (currentPOSCategory === 'ALL') || (p.category_name === currentPOSCategory);
        const matchesSearch = !q || 
            (p.name && p.name.toLowerCase().includes(q)) ||
            (p.barcode && p.barcode.toLowerCase().includes(q));
        return matchesCategory && matchesSearch;
    });
    displayProducts(filtered);
}

window.addToCart = (p, n = 1) => {
    const existing = cart.find(i => i.id === p.id);
    const currentQty = existing ? existing.qty : 0;
    if (currentQty + n > p.quantity) {
        showToast(`${currentLocale.sales?.low_stock_error || 'Stock insuffisant'}: ${p.quantity}`, 'warning');
        return;
    }
    if (existing) existing.qty += n;
    else cart.push({ ...p, qty: n });
    saveCart();
    updateCartUI();
};

window.adjustCartQty = (id, delta) => {
    const item = cart.find(i => i.id === id);
    if (!item) return;
    const newQty = item.qty + delta;
    if (newQty <= 0) {
        removeFromCart(id);
        return;
    }
    const product = allProducts.find(p => p.id === id) || item;
    if (product && newQty > product.quantity) {
        showToast(`${currentLocale.sales?.low_stock_error || 'Stock insuffisant'}: ${product.quantity}`, 'warning');
        return;
    }
    item.qty = newQty;
    saveCart();
    updateCartUI();
};

window.updateCartUI = () => {
    const list = document.getElementById('cart-list');
    if (!list) return;
    const cur = currentSettings.currency || 'XAF';
    if (!cart.length) {
        list.innerHTML = `<p class="text-muted text-center py-8">${currentLocale.sales?.empty_cart || 'Le panier est vide'}</p>`;
        document.getElementById('cart-total-value').textContent = `0 ${cur}`;
        document.getElementById('btn-checkout').disabled = true;
        return;
    }
    list.innerHTML = cart.map(i => `
        <div class="cart-item">
            <div class="cart-item-info">
                <strong>${i.name}</strong>
                <small>${(i.selling_price || 0).toLocaleString()} ${cur}</small>
            </div>
            <div class="cart-qty-control">
                <button class="qty-btn" onclick="adjustCartQty(${i.id}, -1)" title="Diminuer">-</button>
                <span class="qty-count">${i.qty}</span>
                <button class="qty-btn" onclick="adjustCartQty(${i.id}, 1)" title="Augmenter">+</button>
            </div>
            <div class="cart-item-price">${((i.qty || 1) * (i.selling_price || 0)).toLocaleString()} ${cur}</div>
            <button class="cart-remove-btn" onclick="removeFromCart(${i.id})" title="${currentLocale.common?.delete || 'Supprimer'}">✕</button>
        </div>
    `).join('');
    const total = cart.reduce((s, i) => s + (i.qty * i.selling_price), 0);
    document.getElementById('cart-total-value').textContent = `${total.toLocaleString()} ${cur}`;
    document.getElementById('btn-checkout').disabled = cart.length === 0;
};

window.removeFromCart = (id) => { cart = cart.filter(i => i.id !== id); saveCart(); updateCartUI(); };

window.checkout = async () => {
    const btn = document.getElementById('btn-checkout');
    try {
        btn.disabled = true;
        const total = cart.reduce((s, i) => s + (i.qty * i.selling_price), 0);
        const res = await window.electronAPI.completeSale({ cashierId: currentUser.id, items: cart, total });
        if (res.success) {
            cart = [];
            saveCart();
            updateCartUI();

            renderPOS();

            // USE DATA DIRECTLY FROM RESULT
            const filePath = await generateAndSaveReceipt(res.saleId, res);

            // Show Stock Alerts (Persistent in Notif Center)
            if (res.lowStockAlerts && res.lowStockAlerts.length > 0) {
                res.lowStockAlerts.forEach(a => {
                    const product = allProducts.find(p => p.name === a.name);
                    const isEmpty = a.qty === 0;
                    const title = isEmpty
                        ? (currentLocale.notifications?.stock_empty_title || `Stock Épuisé: ${a.name}`).replace('{name}', a.name)
                        : (currentLocale.notifications?.stock_low_title || `Stock Bas: ${a.name}`).replace('{name}', a.name);
                    const message = isEmpty
                        ? (currentLocale.notifications?.stock_empty_msg || `${a.name} est complètement épuisé.`).replace('{name}', a.name)
                        : (currentLocale.notifications?.stock_low_msg || `Il ne reste que ${a.qty} unités.`).replace('{name}', a.name).replace('{qty}', a.qty);
                    addNotification({
                        id: Date.now() + Math.random(),
                        title,
                        message,
                        supplierId: product ? product.supplier_id : null,
                        supplierName: product ? (product.supplier_name || 'Non lié') : 'Inconnu'
                    });
                });
            }

            if (filePath && confirm(currentLocale.sales.sale_success_receipt || "Vente validée! Voulez-vous voir le reçu?")) {
                await window.electronAPI.openFile(filePath);
            }
        } else {
            alert(currentLocale.sales.validation_error || "Erreur validation: " + res.error);
        }
    } catch (err) {
        alert(currentLocale.sales.critical_error || "Critique: " + err.message);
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
            console.error("Sale data load failure for ID:", id, "Data:", data);
            alert("Error: Cannot load sale data #" + id);
            return null;
        }

        const items = data.items || [];
        const headerHeight = 35;
        const itemRowHeight = 9.5;
        const footerHeight = 65; // increased to accommodate barcode
        const totalHeight = Math.max(135, headerHeight + (items.length * itemRowHeight) + footerHeight);

        const doc = createPdfDoc({ unit: 'mm', format: [80, totalHeight] });

        doc.setFontSize(13);
        doc.setFont('Helvetica', 'bold');
        doc.text(currentSettings.name || 'Store', 40, 10, { align: 'center' });
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(8);
        doc.text(`${currentLocale.receipt?.ticket || 'Ticket'} #${id}`, 10, 18);
        const saleDate = data.sale && data.sale.sale_date ? formatPdfDateTime(data.sale.sale_date) : 'N/A';
        doc.text(`${currentLocale.receipt?.date || 'Date'}: ${saleDate}`, 10, 23);
        doc.line(10, 27, 70, 27);

        let y = 33;
        items.forEach(i => {
            const rawName = i.product_name || (currentLocale.receipt?.unknown || 'Unknown');
            const name = rawName.length > 30 ? rawName.substring(0, 28) + '..' : rawName;
            doc.setFont('Helvetica', 'bold');
            doc.setFontSize(8);
            doc.text(name, 10, y);
            doc.setFont('Helvetica', 'normal');
            doc.text(`${i.quantity || 0} x ${formatPdfNumber(i.unit_price || 0)}`, 10, y + 4);
            doc.text(formatPdfNumber(i.subtotal || 0), 70, y + 4, { align: 'right' });
            y += itemRowHeight;
        });

        doc.line(10, y, 70, y);
        y += 6;
        doc.setFontSize(10);
        doc.setFont('Helvetica', 'bold');
        const totalAmt = data.sale ? data.sale.total_amount : 0;
        doc.text(`${currentLocale.receipt?.total || 'TOTAL'}: ${formatPdfAmount(totalAmt)}`, 70, y, { align: 'right' });

        y += 7;
        doc.setFontSize(8);
        doc.setFont('Helvetica', 'normal');
        const cashier = data.sale && data.sale.cashier_name ? data.sale.cashier_name : 'Admin';
        doc.text(`${currentLocale.receipt?.sold_by || 'Vendu par'}: ${cashier}`, 10, y);

        // Barcode for Receipt (Ticket ID)
        const receiptCode = `TKT-${String(id).padStart(6, '0')}`;
        const barcodeDataUrl = generateBarcodeDataUrl(receiptCode, {
            width: 2,
            height: 35,
            fontSize: 9,
            displayValue: true
        });
        if (barcodeDataUrl) {
            y += 3;
            // 80mm width paper, barcode width = 50mm -> x = 15mm
            doc.addImage(barcodeDataUrl, 'PNG', 15, y, 50, 15);
            y += 18;
        } else {
            y += 6;
        }

        doc.setFontSize(8);
        doc.setFont('Helvetica', 'normal');
        doc.text(`${currentLocale.receipt?.thanks || 'Merci de votre visite chez'}`, 40, y, { align: 'center' });
        y += 5;
        doc.setFont('Helvetica', 'bold');
        doc.text(`${currentSettings.name || 'Store'}!`, 40, y, { align: 'center' });

        return await window.electronAPI.saveReceipt(id, pdfOutputBuffer(doc));
    } catch (e) {
        alert(currentLocale.sales?.pdf_error || "PDF Error: " + e.message);
        return null;
    }
}

// --- Basic Renders ---
// --- Basic Renders ---
let inventoryFilterState = {
    search: '',
    category: 'ALL',
    status: 'ALL',
    sortField: 'name',
    sortAsc: true,
    page: 1,
    pageSize: 50,
    selectedIds: new Set()
};

async function renderInventory() {
    allProducts = await window.electronAPI.getProducts() || [];
    const isMaster = currentUser?.role === 'master';

    // Unique categories from products
    const categoriesSet = new Set();
    allProducts.forEach(p => {
        if (p.category_name && p.category_name.trim()) {
            categoriesSet.add(p.category_name.trim());
        }
    });
    const categories = Array.from(categoriesSet).sort();

    // Calculate Real-Time KPI Metrics
    const totalCount = allProducts.length;
    const inStockCount = allProducts.filter(p => p.quantity > (p.low_stock_threshold || 0)).length;
    const lowStockCount = allProducts.filter(p => p.quantity > 0 && p.quantity <= (p.low_stock_threshold || 0)).length;
    const outOfStockCount = allProducts.filter(p => p.quantity === 0).length;
    const totalStockValue = allProducts.reduce((acc, p) => acc + ((p.quantity || 0) * (p.selling_price || 0)), 0);
    const currency = currentSettings.currency || 'XAF';

    document.getElementById('view-container').innerHTML = `
        <div class="inventory-page animate-fade-in">
            <!-- Top Banner & KPI Cards -->
            <div class="inventory-top-banner">
                <div class="inventory-heading">
                    <div class="inventory-heading-icon">
                        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="m7.5 4.27 9 5.15"></path>
                            <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"></path>
                            <path d="m3.3 7 8.7 5 8.7-5"></path>
                            <path d="M12 22V12"></path>
                        </svg>
                    </div>
                    <div class="inventory-heading-text">
                        <h1>${currentLocale.inventory?.title || 'Inventaire'}</h1>
                        <p>Gérez votre stock de produits en temps réel.</p>
                    </div>
                </div>

                <div class="kpi-cards-grid">
                    <div class="kpi-card">
                        <div class="kpi-icon-box kpi-icon-blue">
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <rect width="8" height="8" x="3" y="3" rx="2"></rect>
                                <path d="m7 11 4-4-4-4"></path>
                                <rect width="8" height="8" x="13" y="13" rx="2"></rect>
                            </svg>
                        </div>
                        <div class="kpi-details">
                            <span class="kpi-label">Total produits</span>
                            <span class="kpi-value">${totalCount}</span>
                        </div>
                    </div>

                    <div class="kpi-card">
                        <div class="kpi-icon-box kpi-icon-green">
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"></path>
                                <polyline points="9 12 11 14 15 10"></polyline>
                            </svg>
                        </div>
                        <div class="kpi-details">
                            <span class="kpi-label">En stock</span>
                            <span class="kpi-value">${inStockCount}</span>
                        </div>
                    </div>

                    <div class="kpi-card">
                        <div class="kpi-icon-box kpi-icon-red">
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <circle cx="12" cy="12" r="10"></circle>
                                <line x1="12" y1="8" x2="12" y2="12"></line>
                                <line x1="12" y1="16" x2="12.01" y2="16"></line>
                            </svg>
                        </div>
                        <div class="kpi-details">
                            <span class="kpi-label">Rupture de stock</span>
                            <span class="kpi-value">${outOfStockCount}</span>
                        </div>
                    </div>

                    <div class="kpi-card">
                        <div class="kpi-icon-box kpi-icon-purple">
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <line x1="12" y1="2" x2="12" y2="22"></line>
                                <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>
                            </svg>
                        </div>
                        <div class="kpi-details">
                            <span class="kpi-label">Valeur du stock</span>
                            <span class="kpi-value">${totalStockValue.toLocaleString('fr-FR')} ${currency}</span>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Toolbar / Search / Filters -->
            <div class="inventory-toolbar">
                <div class="toolbar-left">
                    <div class="toolbar-search">
                        <svg class="toolbar-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <circle cx="11" cy="11" r="8"></circle>
                            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                        </svg>
                        <input type="text" id="inventory-search" placeholder="Rechercher un produit, une catégorie ou un code..." class="toolbar-search-input" value="${inventoryFilterState.search}" oninput="handleInventorySearch(this.value)">
                    </div>

                    <select id="inventory-category-select" class="toolbar-select" onchange="handleCategoryFilter(this.value)">
                        <option value="ALL">Toutes les catégories</option>
                        ${categories.map(c => `<option value="${c}" ${inventoryFilterState.category === c ? 'selected' : ''}>${c}</option>`).join('')}
                    </select>

                    <select id="inventory-status-select" class="toolbar-select" onchange="handleStatusFilter(this.value)">
                        <option value="ALL" ${inventoryFilterState.status === 'ALL' ? 'selected' : ''}>Tous les statuts</option>
                        <option value="IN_STOCK" ${inventoryFilterState.status === 'IN_STOCK' ? 'selected' : ''}>En stock</option>
                        <option value="LOW_STOCK" ${inventoryFilterState.status === 'LOW_STOCK' ? 'selected' : ''}>Stock faible</option>
                        <option value="OUT_OF_STOCK" ${inventoryFilterState.status === 'OUT_OF_STOCK' ? 'selected' : ''}>Rupture de stock</option>
                    </select>

                    <button class="btn-filter-toggle" onclick="resetInventoryFilters()" title="Réinitialiser les filtres">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon>
                        </svg>
                        <span>Filtres</span>
                    </button>
                </div>

                <div class="toolbar-right">
                    ${isMaster ? `
                        <button onclick="handleImportInventory()" id="btn-import-inventory" class="btn btn-secondary" style="border-radius: 12px;" title="Importer CSV ou PDF">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                                <polyline points="7 10 12 15 17 10"></polyline>
                                <line x1="12" y1="15" x2="12" y2="3"></line>
                            </svg>
                            Importer
                        </button>
                        <button onclick="showProductModal()" class="btn-add-product">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                <line x1="12" y1="5" x2="12" y2="19"></line>
                                <line x1="5" y1="12" x2="19" y2="12"></line>
                            </svg>
                            <span>Nouveau produit</span>
                        </button>
                    ` : ''}
                </div>
            </div>

            <!-- Table Card -->
            <div class="store-table-card">
                <div class="table-responsive">
                    <table class="store-table">
                        <thead>
                            <tr>
                                <th style="width: 44px;" class="text-center">
                                    <input type="checkbox" id="inventory-select-all" class="custom-checkbox" onchange="toggleSelectAllProducts(this.checked)">
                                </th>
                                <th class="th-sortable" onclick="sortInventoryBy('name')">
                                    Nom du produit <span class="sort-icon">⇅</span>
                                </th>
                                <th class="th-sortable" onclick="sortInventoryBy('category')">
                                    Catégorie <span class="sort-icon">⇅</span>
                                </th>
                                <th class="th-sortable text-right" onclick="sortInventoryBy('price')">
                                    Prix de vente <span class="sort-icon">⇅</span>
                                </th>
                                <th class="th-sortable text-right" onclick="sortInventoryBy('stock')">
                                    Stock <span class="sort-icon">⇅</span>
                                </th>
                                <th class="th-sortable text-right" onclick="sortInventoryBy('threshold')">
                                    Alerte stock bas <span class="sort-icon">⇅</span>
                                </th>
                                <th class="th-sortable text-center" onclick="sortInventoryBy('status')">
                                    Statut <span class="sort-icon">⇅</span>
                                </th>
                                <th class="text-right" style="width: 90px;">Actions</th>
                            </tr>
                        </thead>
                        <tbody id="inventory-tbody">
                            <!-- Injected by filterInventory -->
                        </tbody>
                    </table>
                </div>

                <!-- Pagination Footer -->
                <div class="table-footer-bar" id="inventory-pagination-footer">
                    <!-- Injected by filterInventory -->
                </div>
            </div>
        </div>`;

    updateInventoryTableDisplay();
}

function getFilteredAndSortedProducts() {
    const { search, category, status, sortField, sortAsc } = inventoryFilterState;
    const searchLower = (search || '').toLowerCase().trim();

    let list = allProducts.filter(p => {
        const matchesSearch = !searchLower ||
            (p.name && p.name.toLowerCase().includes(searchLower)) ||
            (p.category_name && p.category_name.toLowerCase().includes(searchLower)) ||
            (p.barcode && p.barcode.toLowerCase().includes(searchLower));

        const matchesCat = (category === 'ALL') || (p.category_name === category);

        let matchesStatus = true;
        if (status === 'IN_STOCK') {
            matchesStatus = (p.quantity > (p.low_stock_threshold || 0));
        } else if (status === 'LOW_STOCK') {
            matchesStatus = (p.quantity > 0 && p.quantity <= (p.low_stock_threshold || 0));
        } else if (status === 'OUT_OF_STOCK') {
            matchesStatus = (p.quantity === 0);
        }

        return matchesSearch && matchesCat && matchesStatus;
    });

    list.sort((a, b) => {
        let valA, valB;
        if (sortField === 'name') {
            valA = (a.name || '').toLowerCase();
            valB = (b.name || '').toLowerCase();
            return sortAsc ? valA.localeCompare(valB) : valB.localeCompare(valA);
        } else if (sortField === 'category') {
            valA = (a.category_name || '').toLowerCase();
            valB = (b.category_name || '').toLowerCase();
            return sortAsc ? valA.localeCompare(valB) : valB.localeCompare(valA);
        } else if (sortField === 'price') {
            valA = a.selling_price || 0;
            valB = b.selling_price || 0;
            return sortAsc ? valA - valB : valB - valA;
        } else if (sortField === 'stock') {
            valA = a.quantity || 0;
            valB = b.quantity || 0;
            return sortAsc ? valA - valB : valB - valA;
        } else if (sortField === 'threshold') {
            valA = a.low_stock_threshold || 0;
            valB = b.low_stock_threshold || 0;
            return sortAsc ? valA - valB : valB - valA;
        } else if (sortField === 'status') {
            const getStatusScore = (p) => p.quantity === 0 ? 0 : (p.quantity <= (p.low_stock_threshold || 0) ? 1 : 2);
            return sortAsc ? getStatusScore(a) - getStatusScore(b) : getStatusScore(b) - getStatusScore(a);
        }
        return 0;
    });

    return list;
}

function updateInventoryTableDisplay() {
    const tbody = document.getElementById('inventory-tbody');
    const footer = document.getElementById('inventory-pagination-footer');
    if (!tbody) return;

    const filtered = getFilteredAndSortedProducts();
    const isMaster = currentUser?.role === 'master';
    const currency = currentSettings.currency || 'XAF';

    const pageSize = inventoryFilterState.pageSize || 50;
    const totalPages = Math.ceil(filtered.length / pageSize) || 1;
    if (inventoryFilterState.page > totalPages) inventoryFilterState.page = 1;
    const currentPage = inventoryFilterState.page || 1;

    const startIdx = (currentPage - 1) * pageSize;
    const endIdx = Math.min(startIdx + pageSize, filtered.length);
    const pageItems = filtered.slice(startIdx, endIdx);

    if (pageItems.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="8" class="text-center" style="padding: 3rem; color: #94a3b8;">
                    <div style="display: flex; flex-direction: column; align-items: center; gap: 0.5rem;">
                        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                            <circle cx="11" cy="11" r="8"></circle>
                            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                        </svg>
                        <span>Aucun produit ne correspond aux filtres sélectionnés.</span>
                    </div>
                </td>
            </tr>`;
    } else {
        tbody.innerHTML = pageItems.map(p => {
            const isSelected = inventoryFilterState.selectedIds.has(p.id);

            // Correct stock status logic
            let statusText = 'En stock';
            let statusClass = 'status-in-stock';

            if (p.quantity === 0) {
                statusText = 'Rupture de stock';
                statusClass = 'status-out-of-stock';
            } else if (p.quantity <= (p.low_stock_threshold || 0)) {
                statusText = 'Stock faible';
                statusClass = 'status-low-stock';
            }

            return `
            <tr id="product-row-${p.id}">
                <td class="text-center">
                    <input type="checkbox" class="custom-checkbox product-checkbox" data-id="${p.id}" ${isSelected ? 'checked' : ''} onchange="toggleSelectProduct(${p.id}, this.checked)">
                </td>
                <td class="product-name-cell">
                    <strong>${p.name}</strong>
                    ${p.barcode ? `
                        <div style="display: flex; align-items: center; gap: 4px; margin-top: 3px;">
                            <span style="font-family: monospace; font-size: 0.72rem; color: var(--text-tertiary); background: var(--bg-hover); padding: 1px 5px; border-radius: 4px; display: inline-flex; align-items: center; gap: 3px;">
                                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 5v14M8 5v14M12 5v14M17 5v14M21 5v14"/></svg>
                                ${p.barcode}
                            </span>
                        </div>` : ''}
                </td>
                <td>
                    <span class="category-pill-badge">${p.category_name || 'Épicerie'}</span>
                </td>
                <td class="text-right" style="font-weight: 500;">
                    ${(p.selling_price || 0).toLocaleString('fr-FR')} ${currency}
                </td>
                <td class="text-right" style="font-weight: 600; color: ${p.quantity === 0 ? 'var(--danger)' : 'inherit'};">
                    ${p.quantity}
                </td>
                <td class="text-right" style="color: var(--text-muted);">
                    ${p.low_stock_threshold || 0}
                </td>
                <td class="text-center">
                    <span class="status-pill ${statusClass}">
                        <span class="status-dot"></span>
                        ${statusText}
                    </span>
                </td>
                <td class="action-cell">
                    <button class="btn-action-trigger" onclick="toggleProductActionMenu(event, ${p.id})" title="Actions">
                        •••
                    </button>
                    <div id="product-menu-${p.id}" class="table-action-menu" style="display: none;">
                        <button class="table-action-item" onclick="closeAllActionMenus(); printProductBarcodeLabel(${p.id})">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M3 5v14M8 5v14M12 5v14M17 5v14M21 5v14"/>
                            </svg>
                            ${currentLocale.inventory?.print_barcode || 'Code-barres'}
                        </button>
                        ${isMaster ? `
                            <button class="table-action-item" onclick="closeAllActionMenus(); showProductModal(${p.id})">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path>
                                </svg>
                                Modifier
                            </button>
                            <button class="table-action-item" onclick="closeAllActionMenus(); showStockAdjustModal(${p.id}, '${(p.name || '').replace(/'/g, "\\'")}', ${p.quantity})">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <line x1="12" y1="5" x2="12" y2="19"></line>
                                    <line x1="5" y1="12" x2="19" y2="12"></line>
                                </svg>
                                Ajuster stock
                            </button>
                            <button class="table-action-item text-danger" onclick="closeAllActionMenus(); deleteProduct(${p.id})">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M3 6h18"></path>
                                    <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
                                    <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
                                </svg>
                                Supprimer
                            </button>
                        ` : `
                            <button class="table-action-item" onclick="closeAllActionMenus(); showProductModal(${p.id})">
                                Détails
                            </button>
                        `}
                    </div>
                </td>
            </tr>`;
        }).join('');
    }

    // Render Pagination Controls
    if (footer) {
        const startDisplay = filtered.length === 0 ? 0 : startIdx + 1;
        const endDisplay = endIdx;

        let pageButtonsHtml = '';
        for (let i = 1; i <= totalPages; i++) {
            pageButtonsHtml += `
                <button class="btn-pagination ${i === currentPage ? 'active' : ''}" onclick="goToInventoryPage(${i})">
                    ${i}
                </button>`;
        }

        footer.innerHTML = `
            <div class="table-footer-text">
                Affichage de ${startDisplay} à ${endDisplay} sur ${filtered.length} produits
            </div>
            <div class="pagination-controls">
                <button class="btn-pagination" ${currentPage === 1 ? 'disabled' : ''} onclick="goToInventoryPage(${currentPage - 1})">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="15 18 9 12 15 6"></polyline>
                    </svg>
                </button>
                ${pageButtonsHtml}
                <button class="btn-pagination" ${currentPage === totalPages || totalPages === 0 ? 'disabled' : ''} onclick="goToInventoryPage(${currentPage + 1})">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="9 18 15 12 9 6"></polyline>
                    </svg>
                </button>
            </div>`;
    }
}

// Global Handlers for Inventory
window.handleInventorySearch = (val) => {
    inventoryFilterState.search = val;
    inventoryFilterState.page = 1;
    updateInventoryTableDisplay();
};

window.handleCategoryFilter = (cat) => {
    inventoryFilterState.category = cat;
    inventoryFilterState.page = 1;
    updateInventoryTableDisplay();
};

window.handleStatusFilter = (status) => {
    inventoryFilterState.status = status;
    inventoryFilterState.page = 1;
    updateInventoryTableDisplay();
};

window.resetInventoryFilters = () => {
    inventoryFilterState.search = '';
    inventoryFilterState.category = 'ALL';
    inventoryFilterState.status = 'ALL';
    inventoryFilterState.page = 1;
    const searchInput = document.getElementById('inventory-search');
    const catSelect = document.getElementById('inventory-category-select');
    const statusSelect = document.getElementById('inventory-status-select');
    if (searchInput) searchInput.value = '';
    if (catSelect) catSelect.value = 'ALL';
    if (statusSelect) statusSelect.value = 'ALL';
    updateInventoryTableDisplay();
};

window.sortInventoryBy = (field) => {
    if (inventoryFilterState.sortField === field) {
        inventoryFilterState.sortAsc = !inventoryFilterState.sortAsc;
    } else {
        inventoryFilterState.sortField = field;
        inventoryFilterState.sortAsc = true;
    }
    updateInventoryTableDisplay();
};

window.goToInventoryPage = (page) => {
    inventoryFilterState.page = page;
    updateInventoryTableDisplay();
};

window.toggleSelectAllProducts = (checked) => {
    const checkboxes = document.querySelectorAll('.product-checkbox');
    checkboxes.forEach(cb => {
        cb.checked = checked;
        const id = parseInt(cb.dataset.id);
        if (checked) inventoryFilterState.selectedIds.add(id);
        else inventoryFilterState.selectedIds.delete(id);
    });
};

window.toggleSelectProduct = (id, checked) => {
    if (checked) inventoryFilterState.selectedIds.add(id);
    else inventoryFilterState.selectedIds.delete(id);
};

window.toggleProductActionMenu = (event, id) => {
    event.stopPropagation();
    const menu = document.getElementById(`product-menu-${id}`);
    const isVisible = menu && menu.style.display === 'flex';
    closeAllActionMenus();
    if (menu && !isVisible) {
        menu.style.display = 'flex';
    }
};

window.closeAllActionMenus = () => {
    document.querySelectorAll('.table-action-menu').forEach(m => m.style.display = 'none');
};

document.addEventListener('click', () => {
    window.closeAllActionMenus();
});

window.handleGlobalSearch = async (query) => {
    if (!query) return;
    await switchView('inventory');
    inventoryFilterState.search = query;
    const searchInput = document.getElementById('inventory-search');
    if (searchInput) searchInput.value = query;
    updateInventoryTableDisplay();
};

window.showStockAdjustModal = (id, name, currentQty) => {
    const modalContent = document.getElementById('modal-content');
    if (!modalContent) return;
    modalContent.innerHTML = `
        <div class="modal-header">
            <h3>Ajuster le stock : ${name}</h3>
            <button class="close-btn" onclick="closeModal()">&times;</button>
        </div>
        <form id="stock-adjust-form" onsubmit="handleQuickStockAdjust(event, ${id})">
            <div class="input-group">
                <label>Stock actuel</label>
                <input type="number" value="${currentQty}" disabled>
            </div>
            <div class="input-group">
                <label>Nouveau stock</label>
                <input type="number" id="quick-stock-qty" min="0" value="${currentQty}" required>
            </div>
            <div class="input-group">
                <label>Raison de l'ajustement</label>
                <input type="text" id="quick-stock-reason" placeholder="Ex: Réapprovisionnement, Inventaire physique...">
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 0.75rem; margin-top: 1.5rem;">
                <button type="button" class="btn btn-secondary" onclick="closeModal()">Annuler</button>
                <button type="submit" class="btn btn-primary">Enregistrer</button>
            </div>
        </form>`;
    document.getElementById('modal-container').style.display = 'flex';
};

window.handleQuickStockAdjust = async (e, id) => {
    e.preventDefault();
    const newQty = parseInt(document.getElementById('quick-stock-qty').value);
    const reason = document.getElementById('quick-stock-reason').value;
    try {
        const product = allProducts.find(p => p.id === id);
        if (product) {
            product.quantity = newQty;
            await window.electronAPI.saveProduct(product);
            closeModal();
            showToast("Stock mis à jour avec succès !", "success");
            await renderInventory();
        }
    } catch (err) {
        showToast("Erreur lors de l'ajustement : " + err.message, "error");
    }
};

window.filterInventory = () => {
    updateInventoryTableDisplay();
};

async function renderSalesHistory() {
    const history = await window.electronAPI.getSalesHistory() || [];
    document.getElementById('sales-content').innerHTML = `
        <div class="card animate-fade-in"><table class="data-table"><thead><tr><th>#ID</th><th>${currentLocale.receipt.date}</th><th>${currentLocale.sales.total}</th><th>${currentLocale.sales.receipt}</th></tr></thead>
        <tbody>${history.map(s => `<tr><td>${s.id}</td><td>${new Date(s.sale_date).toLocaleString()}</td><td>${s.total_amount.toLocaleString()}</td><td><button class="btn btn-outline" style="padding: 4px 8px; font-size: 0.8rem;" onclick="printHistoryReceipt(${s.id})">${currentLocale.common.print}</button></td></tr>`).join('')}</tbody></table></div>`;
}
window.printHistoryReceipt = async (id) => { const path = await generateAndSaveReceipt(id); if (path) window.electronAPI.openFile(path); };

async function renderSettings() {
    const isMaster = currentUser?.role === 'master';

    document.getElementById('view-container').innerHTML = `
        <div class="settings-view animate-fade-in">
            <div class="card p-0 overflow-hidden">
                <div class="flex border-b" style="background: var(--bg-main); border-bottom: 1px solid var(--border);">
                    <button class="p-4 px-8 border-b-2 font-bold" id="set-tab-gen" style="border-bottom: 3px solid var(--primary); color: var(--primary);">${currentLocale.settings.shop}</button>

                    ${isMaster ? `<button class="p-4 px-8 font-bold" id="set-tab-users">${currentLocale.settings.team}</button>` : ''}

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

    await renderSettingsTab('general');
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

    const status = await window.electronAPI.checkAppStatus();

    if (tab === 'general') {

        const allCurrencies = [
            { code: 'XAF', name: 'CFA Franc BEAC (Cameroon, Central Africa)' },
            { code: 'USD', name: 'US Dollar (United States)' },
            { code: 'EUR', name: 'Euro (European Union)' },
            { code: 'GBP', name: 'British Pound (United Kingdom)' },
            { code: 'NGN', name: 'Nigerian Naira (Nigeria)' },
            { code: 'GHS', name: 'Ghanaian Cedi (Ghana)' },
            { code: 'XOF', name: 'CFA Franc BCEAO (West Africa)' },
            { code: 'ZAR', name: 'South African Rand (South Africa)' },
            { code: 'KES', name: 'Kenyan Shilling (Kenya)' },
            { code: 'EGP', name: 'Egyptian Pound (Egypt)' },
            { code: 'MAD', name: 'Moroccan Dirham (Morocco)' },
            { code: 'TND', name: 'Tunisian Dinar (Tunisia)' },
            { code: 'ETB', name: 'Ethiopian Birr (Ethiopia)' },
            { code: 'UGX', name: 'Ugandan Shilling (Uganda)' },
            { code: 'TZS', name: 'Tanzanian Shilling (Tanzania)' },
            { code: 'RWF', name: 'Rwandan Franc (Rwanda)' },
            { code: 'GBP', name: 'British Pound (UK)' },
            { code: 'CAD', name: 'Canadian Dollar (Canada)' },
            { code: 'AUD', name: 'Australian Dollar (Australia)' },
            { code: 'CHF', name: 'Swiss Franc (Switzerland)' },
            { code: 'SEK', name: 'Swedish Krona (Sweden)' },
            { code: 'MXN', name: 'Mexican Peso (Mexico)' },
            { code: 'AED', name: 'UAE Dirham (UAE)' },
            { code: 'SAR', name: 'Saudi Riyal (Saudi Arabia)' },
            { code: 'TRY', name: 'Turkish Lira (Turkey)' },
            { code: 'RUB', name: 'Russian Ruble (Russia)' },
        ];

        panel.innerHTML = `
            <div class="animate-fade-in" style="max-width: 600px; display: grid; gap: 2rem;">
                
                <!-- Group 1: Identity -->
                <div class="card" style="padding: 1.5rem;">
                    <h3 class="mb-4" style="color: var(--primary);">${currentLocale.settings.shop}</h3>

                    <div class="input-group">
                        <label>${currentLocale.settings.shop_name}</label>
                        <input type="text" id="set-name" value="${currentSettings.name}" ${!isMaster ? 'disabled' : ''} style="padding: 1rem;">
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
                                <option value="light" ${currentSettings.theme === 'light' ? 'selected' : ''}>Light</option>

                                <option value="dark" ${currentSettings.theme === 'dark' ? 'selected' : ''}>Dark</option>

                            </select>
                        </div>
                    </div>
                </div>

                <!-- Group 2: Regional & Security -->
                <div class="card" style="padding: 1.5rem;">
                    <h3 class="mb-4" style="color: var(--primary);">${currentLocale.settings.regional_security || 'Regional & Security'}</h3>

                    <div class="grid grid-cols-2 gap-4">
                        <div class="input-group">
                            <label>${currentLocale.settings.currency || 'Currency'}</label>
                            <select id="set-currency" class="w-full p-3" ${!isMaster ? 'disabled' : ''} style="border-radius: 8px; border: 1px solid var(--border);">
                                ${allCurrencies.map(c => `<option value="${c.code}" ${(currentSettings.currency || 'XAF') === c.code ? 'selected' : ''}>${c.code} — ${c.name}</option>`).join('')}
                            </select>
                        </div>
                        <div class="input-group">
                            <label>${currentLocale.settings.idle_logout || 'Idle Logout (Minutes)'}</label>
                            <input type="number" id="set-idle" value="${Math.round(idleTimeLimit / 60000) || 3}" min="1" max="60" ${!isMaster ? 'disabled' : ''} style="padding: 0.8rem;">
                        </div>
                    </div>
                </div>

                <!-- Group 3: Data Management -->
                <div class="card" style="padding: 1.5rem;">
                    <h3 class="mb-4" style="color: var(--primary);">${currentLocale.settings.data_management || 'Data Management'}</h3>

                    <div class="flex items-center justify-between gap-4 p-4" style="background: var(--bg-main); border-radius: 12px; border: 1px solid var(--border);">
                        <div>
                            <h4 style="margin:0;">${currentLocale.settings.backup}</h4>
                            <p class="text-muted" style="font-size: 0.8rem; margin:0;">${currentLocale.settings.backup_reminder}</p>
                        </div>
                        <button onclick="triggerBackup()" class="btn btn-outline" style="white-space: nowrap;">${currentLocale.settings.backup_now}</button>
                    </div>

                    ${isMaster ? `
                    <div class="mt-6 pt-6 border-t" style="border-top: 1px solid var(--border);">
                        <h4 class="mb-3">${currentLocale.settings.license_info || 'License Information'}</h4>

                        <div style="display: flex; align-items: center; gap: 12px; padding: 12px 16px; background: var(--bg-main); border-radius: 10px; border: 1px solid var(--border); width: fit-content;">
                            <div style="font-weight: 700; color: var(--primary); font-size: 0.9rem; letter-spacing: 0.5px;">
                                ${(status.planType || 'Standard').toUpperCase()} ${currentLocale.settings.plan || 'PLAN'}
                            </div>
                            <div style="width: 1px; height: 16px; background: var(--border);"></div>
                            <div class="text-muted" style="font-size: 0.85rem; font-weight: 500;" id="license-status-msg">
                                <!-- Dynamic Status -->
                            </div>
                        </div>
                    </div>
                    ` : ''}
                </div>

                <button onclick="saveAdvancedSettings()" class="btn btn-primary mt-4" style="padding: 1.25rem; font-size: 1.1rem; font-weight: 700;">${currentLocale.settings.apply}</button>
            </div>
        `;

        const statusMsgEl = document.getElementById('license-status-msg');
        if (statusMsgEl) {
            let msg = status.statusMessage || 'Active';
            if (!status.isActivated) {
                msg = currentLocale.settings.unlicensed || "Unlicensed";
            } else if (status.isExpired) {
                msg = currentLocale.settings.expired || "Expired";
            } else if (status.expiryDate) {
                const diffMs = new Date(status.expiryDate) - new Date();
                if (diffMs > 0) {
                    const dLeft = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
                    if (diffMs < 60 * 60 * 1000) {
                        const mins = Math.ceil(diffMs / (1000 * 60));
                        msg = (currentLocale.settings.mins_remaining || "Reste {mins} min").replace('{mins}', mins);
                    } else if (diffMs < 24 * 60 * 60 * 1000) {
                        msg = currentLocale.settings.expires_today || "Expire aujourd'hui";
                    } else {
                        msg = (currentLocale.settings.days_remaining || "Reste {days} jours").replace('{days}', dLeft);
                    }
                }
            }
            statusMsgEl.textContent = msg;
        }

        window.filterCurrencyList = (val) => {
            const sel = document.getElementById('set-currency');
            if (!sel) return;
            Array.from(sel.options).forEach(o => {
                o.style.display = o.text.toLowerCase().includes(val.toLowerCase()) ? '' : 'none';
            });
        };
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
                                        <button onclick="showChangePasswordModal(${u.id}, '${u.username}')" class="btn-icon" style="color: var(--primary); margin-right: 8px;">Edit</button>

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
                <input type="text" id="u-name" required placeholder="${currentLocale.suppliers.example_name || "Ex: Jean Dupont"}">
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
            <div class="input-group mb-4">
                <label>${currentLocale.settings.admin_code}</label>
                <input type="password" id="u-admin-pass" required placeholder="••••">
            </div>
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
    const adminPassword = document.getElementById('u-admin-pass').value;
    const newPassword = document.getElementById('u-new-pass').value;

    const res = await window.electronAPI.updateUserPassword({ id, newPassword, adminPassword });
    if (res.success) {
        closeModal();
        showToast(currentLocale.common.success, "success");
    } else {
        if (res.error === 'PASSWORD_MATCH_MASTER') {
            showToast(currentLocale.settings.master_password_error, "error");
        } else if (res.error === 'ADMIN_AUTH_FAILED') {
            showToast(currentLocale.login.error, "error"); // Reuse "Incorrect password"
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
    const currencyEl = document.getElementById('set-currency');
    const currency = currencyEl ? currencyEl.value : (currentSettings.currency || 'XAF');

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
        const currency = document.getElementById('set-currency').value;
        const idleMins = parseInt(document.getElementById('set-idle').value) || 3;

        currentSettings.name = name;
        currentSettings.language = lang;
        currentSettings.theme = theme;
        currentSettings.currency = currency;
        idleTimeLimit = idleMins * 60000;

        // Persist globally
        if (currentUser.role === 'master') {
            await window.electronAPI.saveSetting('currency', currency);
            // Save idle limit to user preferences or global? Let's use global for now.
            await window.electronAPI.saveSetting('idle_timeout', idleTimeLimit.toString());
        }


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
        showToast(currentLocale.settings.save_error || "Error saving settings", "error");
    }
};

window.triggerBackup = async () => {
    const res = await window.electronAPI.backupDatabase();
    if (res.success) {
        showToast(currentLocale.common.success + " " + res.path, "success");
    } else if (res.error !== 'Cancelled') {
        showToast(currentLocale.common.error + ": " + res.error, "error");
    }
};


window.expandAnalyticsCard = (cardId) => {
    const card = document.getElementById(cardId);
    if (!card || !lastBiData || typeof Chart === 'undefined') return;
    const overlay = document.getElementById('analytics-overlay');
    const clone = card.cloneNode(true);
    clone.id = cardId + '-expanded';

    const styles = window.getComputedStyle(card);
    const bg = styles.backgroundColor;
    const color = styles.color;

    clone.querySelectorAll('*').forEach(el => {
        if (el.style.maxHeight) el.style.maxHeight = 'none';
        if (el.style.overflowY) el.style.overflowY = 'visible';
    });

    clone.style.cssText = `
        position:fixed; inset:0; z-index:9999; margin:2rem; border-radius:24px;
        background:${bg}; color:${color};
        box-shadow:0 25px 80px rgba(0,0,0,0.6);
        overflow:auto; padding:4rem; cursor:default;
        display:flex; flex-direction:column;
    `;

    clone.onclick = null;
    const closeBtn = document.createElement('button');
    closeBtn.innerHTML = '✕';
    closeBtn.className = 'close-btn';
    closeBtn.style.cssText = `position:absolute;top:2rem;right:2rem;font-size:2.5rem;z-index:10;opacity:0.7;cursor:pointer;background:none;border:none;color:${color === 'rgb(255, 255, 255)' ? 'white' : 'inherit'};`;
    closeBtn.onclick = () => { overlay.style.display = 'none'; clone.remove(); };
    clone.prepend(closeBtn);

    overlay.style.display = 'flex';
    overlay.onclick = () => { overlay.style.display = 'none'; clone.remove(); };
    document.body.appendChild(clone);

    setTimeout(() => {
        const canvases = clone.querySelectorAll('canvas');
        canvases.forEach(canvas => {
            const type = canvas.id.includes('top') ? 'bar' : (canvas.id.includes('peak') ? 'line' : 'doughnut');
            const cur = currentSettings.currency || 'XAF';
            let chartData = null;
            let options = { responsive: true, maintainAspectRatio: false };

            if (type === 'bar') {
                chartData = {
                    labels: lastBiData.topProducts.map(p => p.name),
                    datasets: [{ label: currentLocale.analytics.revenue + ' (' + cur + ')', data: lastBiData.topProducts.map(p => p.revenue), backgroundColor: 'rgba(79, 70, 229, 0.8)', borderRadius: 5 }]
                };
                options.indexAxis = 'y';
            } else if (type === 'line') {
                chartData = {
                    labels: lastBiData.peakHours.map(h => h.hour + 'h'),
                    datasets: [{ label: currentLocale.analytics.transactions, data: lastBiData.peakHours.map(h => h.count), borderColor: '#10b981', tension: 0.4, fill: true, backgroundColor: 'rgba(16, 185, 129, 0.1)' }]
                };
            } else {
                chartData = {
                    labels: lastBiData.expenseBreakdown.map(e => e.category),
                    datasets: [{ data: lastBiData.expenseBreakdown.map(e => e.total), backgroundColor: ['#4f46e5', '#10b981', '#f59e0b', '#ef4444', '#3b82f6', '#8b5cf6'] }]
                };
                options.plugins = { legend: { position: 'right', labels: { color: color } } };
            }
            new Chart(canvas, { type, data: chartData, options });
        });
    }, 250);
};

let lastBiData = null;
async function renderAnalytics() {
    const summary = await window.electronAPI.getAnalyticsSummary() || {};
    const bi = { ...EMPTY_ANALYTICS, ...(await window.electronAPI.getAdvancedAnalytics() || {}) };
    bi.growth = { ...EMPTY_ANALYTICS.growth, ...(bi.growth || {}) };
    bi.inventoryVal = { ...EMPTY_ANALYTICS.inventoryVal, ...(bi.inventoryVal || {}) };
    lastBiData = bi;

    if (!currentLocale.analytics) {
        currentLocale.analytics = { sales: 'Ventes', net_cash: 'Cash Net', stock_value: 'Valeur Stock', expenses: 'Dépenses', top_selling: 'Top Ventes', peak_hours: 'Heures d\'Affluence', high_margin: 'Marge Élevée', cashier_performance: 'Performance Caissiers', insight_title: 'Aperçu', velocity_title: 'Vélocité' };
    }

    const totalSales = summary.totalSales || 0;
    const totalExpenses = summary.totalExpenses || 0;
    const netCash = totalSales - totalExpenses;

    // Calculate Growth %
    const growthVal = bi.growth.previous > 0 ? ((bi.growth.current - bi.growth.previous) / bi.growth.previous * 100).toFixed(1) : 0;
    const growthClass = growthVal >= 0 ? 'status-ok' : 'status-low';

    const cur = currentSettings.currency || 'XAF';

    document.getElementById('view-container').innerHTML = `
        <div class="analytics-view animate-fade-in space-y-6">
            <!-- Row 1: Summary Stats -->
            <div class="grid grid-cols-4 gap-4 mb-6">
                <div class="card glass p-4 border-l-4" style="border-color: var(--primary);">
                    <small class="text-muted font-bold">${currentLocale.analytics.sales.toUpperCase()}</small>
                    <div class="text-2xl font-bold">${totalSales.toLocaleString()} ${cur}</div>
                    <div class="text-xs mt-2 ${growthClass}">${growthVal >= 0 ? '↑' : '↓'} ${Math.abs(growthVal)}% ${currentLocale.analytics.vs_last_month || 'vs last month'}</div>
                </div>
                <div class="card glass p-4 border-l-4" style="border-color: #10b981;">
                    <small class="text-muted font-bold">${currentLocale.analytics.net_cash.toUpperCase()}</small>
                    <div class="text-2xl font-bold">${netCash.toLocaleString()} ${cur}</div>
                </div>
                <div class="card glass p-4 border-l-4" style="border-color: #f59e0b;">
                    <small class="text-muted font-bold">${currentLocale.analytics.stock_value.toUpperCase()}</small>
                    <div class="text-2xl font-bold">${bi.inventoryVal.cost.toLocaleString()} ${cur}</div>
                </div>
                <div class="card glass p-4 border-l-4" style="border-color: #ef4444;">
                    <small class="text-muted font-bold">${currentLocale.analytics.expenses.toUpperCase()}</small>
                    <div class="text-2xl font-bold">${totalExpenses.toLocaleString()} ${cur}</div>
                </div>
            </div>

            <!-- Row 2: Charts (click to expand) -->
            <div class="grid grid-cols-2 gap-6 mb-6">
                <div id="ac-top-selling" class="card p-6" style="cursor:pointer;" onclick="expandAnalyticsCard('ac-top-selling')" title="${currentLocale.analytics.click_expand || 'Click to expand'}">
                    <h3>${currentLocale.analytics.top_selling}</h3>

                    <div style="height: 250px;"><canvas id="topProductsChart"></canvas></div>
                </div>
                <div id="ac-peak-hours" class="card p-6" style="cursor:pointer;" onclick="expandAnalyticsCard('ac-peak-hours')" title="${currentLocale.analytics.click_expand || 'Click to expand'}">
                    <h3>${currentLocale.analytics.peak_hours}</h3>

                    <div style="height: 250px;"><canvas id="peakHoursChart"></canvas></div>
                </div>
            </div>

            <div class="grid grid-cols-2 gap-6 mb-6">
                <div id="ac-expenses" class="card p-6" style="cursor:pointer;" onclick="expandAnalyticsCard('ac-expenses')" title="${currentLocale.analytics.click_expand || 'Click to expand'}">
                    <h3>${currentLocale.analytics.expense_breakdown}</h3>

                    <div style="height: 250px;"><canvas id="expenseChart"></canvas></div>
                </div>
                <div id="ac-high-margin" class="card p-6" style="cursor:pointer;" onclick="expandAnalyticsCard('ac-high-margin')" title="${currentLocale.analytics.click_expand || 'Click to expand'}">
                    <h3>${currentLocale.analytics.high_margin}</h3>

                    <div style="max-height:280px; overflow-y:auto;">
                        <table class="data-table mt-4">
                            <thead><tr><th>${currentLocale.analytics.product}</th><th>${currentLocale.analytics.margin}</th></tr></thead>
                            <tbody>
                                ${(bi.highMargins || []).map(m => `<tr><td>${m.name}</td><td><span class="status-pill status-ok">${Number(m.margin || 0).toFixed(1)}%</span></td></tr>`).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            <!-- Row 3: Performance Tables -->
            <div class="grid grid-cols-2 gap-6 mb-6">
                <div id="ac-cashier" class="card overflow-hidden" style="cursor:pointer;" onclick="expandAnalyticsCard('ac-cashier')" title="${currentLocale.analytics.click_expand || 'Click to expand'}">
                    <div class="p-4 border-b" style="background: var(--bg-main);"><h3>${currentLocale.analytics.cashier_performance}</h3></div>

                    <table class="data-table">
                        <thead><tr><th>${currentLocale.analytics.cashier}</th><th>${currentLocale.analytics.orders}</th><th>${currentLocale.analytics.revenue}</th></tr></thead>
                        <tbody id="cashier-stats-body"></tbody>
                    </table>
                </div>
                <div id="ac-velocity" class="card p-6" style="cursor:pointer;" onclick="expandAnalyticsCard('ac-velocity')" title="${currentLocale.analytics.click_expand || 'Click to expand'}">
                    <h3>${currentLocale.analytics.velocity_title || 'Product Velocity'}</h3>

                    <div id="velocity-content" class="grid grid-cols-1 gap-4 mt-4" style="max-height:280px; overflow-y:auto;">
                        <!-- Content will be injected below -->
                        <div class="text-center py-8 text-muted">Chargement...</div>
                    </div>
                </div>
            </div>

            <!-- Row 4: Insight -->
            <div id="ac-insight" class="card p-6" style="background: var(--primary); cursor:pointer;" onclick="expandAnalyticsCard('ac-insight')" title="${currentLocale.analytics.click_expand || 'Click to expand'}">
                <h3 style="color: white;">${currentLocale.analytics.insight_title}</h3>

                <p class="mt-4 opacity-90" style="color:white;">
                    ${currentLocale.analytics.insight_prefix} <strong>${bi.inventoryVal.retail.toLocaleString()} ${cur}</strong> ${currentLocale.analytics.insight_suffix}
                    ${growthVal > 0 ? currentLocale.analytics.insight_growing : currentLocale.analytics.insight_optimizing}
                </p>
            </div>

            <!-- Overlay backdrop -->
            <div id="analytics-overlay" style="display:none; position:fixed; inset:0; background:rgba(0,0,0,0.7); z-index:9998; backdrop-filter:blur(8px);"></div>
        </div>`;

    // Render Cashier Performance
    const cashierData = await window.electronAPI.getCashierPerformance() || [];
    document.getElementById('cashier-stats-body').innerHTML = cashierData.map(c => `
        <tr><td><strong>${c.username}</strong></td><td>${c.transactions}</td><td>${c.revenue.toLocaleString()} ${cur}</td></tr>
    `).join('');

    // Render Product Velocity
    const vel = await window.electronAPI.getProductVelocity();
    const loc = currentLocale.analytics;
    const makeVelTable = (items, emptyMsg) => {
        if (!items || items.length === 0) return `<p class="text-muted" style="padding:1rem;">${emptyMsg}</p>`;
        return `<div style="max-height:260px; overflow-y:auto;">
        <table class="data-table">
            <thead><tr><th>${loc.product || 'Produit'}</th><th>${loc.units_sold || 'Unités Vendues'}</th><th>${loc.last_sale || 'Dernière Vente'}</th></tr></thead>
            <tbody>
                ${items.map(p => {
            const lastSale = p.last_sale_date ? new Date(p.last_sale_date).toLocaleDateString(currentSettings.language === 'en' ? 'en-US' : 'fr-FR') : (loc.never || 'Jamais');
            return `<tr><td>${p.name}</td><td><strong>${p.units_sold}</strong></td><td>${lastSale}</td></tr>`;
        }).join('')}
            </tbody>
        </table></div>`;
    };

    const velocityHtml = `
        <div style="border-radius:12px; background:rgba(16,185,129,0.08); border:1px solid rgba(16,185,129,0.3); padding:1rem;">
            <h4 style="color:#10b981; margin-bottom:0.5rem;">${loc.fast_sellers || 'Fast Sellers'}</h4>

            <p style="font-size:0.78rem; color:var(--text-muted); margin-bottom:1rem;">${loc.fast_desc || 'Selling at or above average.'}</p>
            ${makeVelTable(vel.fastSellers, '—')}
        </div>
        <div style="border-radius:12px; background:rgba(245,158,11,0.08); border:1px solid rgba(245,158,11,0.3); padding:1rem;">
            <h4 style="color:#f59e0b; margin-bottom:0.5rem;">${loc.slow_movers || 'Slow Movers'}</h4>

            <p style="font-size:0.78rem; color:var(--text-muted); margin-bottom:1rem;">${loc.slow_desc || 'Selling below average.'}</p>
            ${makeVelTable(vel.slowMovers, '—')}
        </div>
        <div style="border-radius:12px; background:rgba(239,68,68,0.08); border:1px solid rgba(239,68,68,0.3); padding:1rem;">
            <h4 style="color:#ef4444; margin-bottom:0.5rem;">${loc.dead_products || 'Dead Products'}</h4>

            <p style="font-size:0.78rem; color:var(--text-muted); margin-bottom:1rem;">${loc.dead_desc || 'Zero sales in 30 days.'}</p>
            ${makeVelTable(vel.deadProducts, '—')}
        </div>
    `;

    const mainVelContent = document.getElementById('velocity-content');
    if (mainVelContent) {
        mainVelContent.innerHTML = velocityHtml;
    }

    // --- Chart Implementations ---
    if (typeof Chart === 'undefined') {
        showToast((currentLocale.analytics?.chart_unavailable || 'Charts unavailable') + ' — reload the app.', 'error');
        return;
    }

    const topCtx = document.getElementById('topProductsChart');
    if (topCtx && bi.topProducts?.length) {
        if (topCtx._chart) topCtx._chart.destroy();
        topCtx._chart = new Chart(topCtx, {
            type: 'bar',
            data: {
                labels: bi.topProducts.map(p => p.name),
                datasets: [{ label: currentLocale.analytics.revenue + ' (' + cur + ')', data: bi.topProducts.map(p => p.revenue), backgroundColor: 'rgba(79, 70, 229, 0.8)', borderRadius: 5 }]
            },
            options: { responsive: true, maintainAspectRatio: false, indexAxis: 'y' }
        });
    }

    const peakCtx = document.getElementById('peakHoursChart');
    if (peakCtx && bi.peakHours?.length) {
        if (peakCtx._chart) peakCtx._chart.destroy();
        peakCtx._chart = new Chart(peakCtx, {
            type: 'line',
            data: {
                labels: bi.peakHours.map(h => h.hour + 'h'),
                datasets: [{ label: currentLocale.analytics.transactions, data: bi.peakHours.map(h => h.count), borderColor: '#10b981', tension: 0.4, fill: true, backgroundColor: 'rgba(16, 185, 129, 0.1)' }]
            },
            options: { responsive: true, maintainAspectRatio: false }
        });
    }

    const expCtx = document.getElementById('expenseChart');
    if (expCtx && bi.expenseBreakdown?.length) {
        if (expCtx._chart) expCtx._chart.destroy();
        expCtx._chart = new Chart(expCtx, {
            type: 'doughnut',
            data: {
                labels: bi.expenseBreakdown.map(e => e.category),
                datasets: [{ data: bi.expenseBreakdown.map(e => e.total), backgroundColor: ['#4f46e5', '#10b981', '#f59e0b', '#ef4444', '#3b82f6', '#8b5cf6'] }]
            },
            options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'right' } } }
        });
    }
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
                label: `Ventes (${currentSettings.currency || 'XAF'})`,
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
            <td>${s.phone || '-'}</td>
            <td>${s.email || '-'}</td>
            <td><small>${s.address || '-'}</small></td>
            ${isMaster ? `<td>
                <button onclick="showSupplierModal(${s.id})" class="btn-icon" title="Modifier">EDIT</button>
                <button onclick="deleteSupplier(${s.id})" class="btn-icon" title="Supprimer" style="color: #ef4444;">DELETE</button>
            </td>` : ''}
        </tr>`).join('');
};

window.filterSuppliers = async (val) => {
    const allSuppliers = await window.electronAPI.getSuppliers() || [];
    const filtered = allSuppliers.filter(s =>
        s.name.toLowerCase().includes(val.toLowerCase())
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
        phone: document.getElementById('s-phone').value,
        email: document.getElementById('s-email').value,
        address: document.getElementById('s-address').value
    };
    const res = await window.electronAPI.saveSupplier(supplier);
    if (res.success) {
        closeModal();
        renderSuppliers();
        showToast(currentLocale.suppliers.save_success || "Fournisseur enregistré avec succès!", "success");
    } else {
        showToast("Erreur: " + res.error, "error");
    }
};

window.deleteSupplier = async (id) => {
    if (confirm(currentLocale.suppliers.confirm_delete || "Supprimer ce fournisseur ? Cette action est irréversible.")) {
        const res = await window.electronAPI.deleteSupplier(id);
        if (res.success) {
            renderSuppliers();
            showToast(currentLocale.suppliers.delete_success || "Fournisseur supprimé.", "info");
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
            <td style="color: #ef4444; font-weight: 600;">-${e.amount.toLocaleString()} ${currentSettings.currency || 'XAF'}</td>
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
                <input type="text" id="e-desc" placeholder="${currentLocale.expenses.example_expense || "Ex: Rent, Electricity..."}" required>
            </div>
            <div class="grid grid-cols-2 gap-4">
                <div class="input-group">
                    <label>${currentLocale.expenses.amount} (${currentSettings.currency || 'XAF'})</label>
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
        showToast(currentLocale.expenses.save_success || "Dépense enregistrée!", "success");
    } else {
        showToast(currentLocale.common.error + ": " + res.error, "error");
    }
};

window.deleteExpense = async (id) => {
    if (confirm(currentLocale.expenses.confirm_delete || "Supprimer cette dépense ?")) {
        const res = await window.electronAPI.deleteExpense(id);
        if (res.success) {
            renderExpenses();
            showToast(currentLocale.expenses.delete_success || "Dépense supprimée.", "info");
        }
    }
};

function renderReports() {
    document.getElementById('view-container').innerHTML = `
        <div class="reports-view animate-fade-in">
            <div class="grid grid-cols-3 gap-6">
                <div class="card p-6 text-center hover-scale" style="cursor: pointer;" onclick="showReportOptions('daily')">
                    <div style="font-size: 3rem; margin-bottom: 1rem;"></div>

                    <h3>${currentLocale.reports.daily}</h3>
                    <p class="text-muted">${currentLocale.reports.daily} summary.</p>
                </div>
                <div class="card p-6 text-center hover-scale" style="cursor: pointer;" onclick="showReportOptions('stock')">
                    <div style="font-size: 3rem; margin-bottom: 1rem;"></div>

                    <h3>${currentLocale.reports.stock}</h3>
                    <p class="text-muted">${currentLocale.reports.stock} status.</p>
                </div>
                <div class="card p-6 text-center hover-scale" style="cursor: pointer;" onclick="showReportOptions('expenses')">
                    <div style="font-size: 3rem; margin-bottom: 1rem;"></div>

                    <h3>${currentLocale.reports.expenses}</h3>
                    <p class="text-muted">${currentLocale.reports.expenses} summary.</p>
                </div>
                <div class="card p-6 text-center hover-scale" style="cursor: pointer; grid-column: span 3;" onclick="showReportOptions('monthly')">

                    <div style="font-size: 3rem; margin-bottom: 1rem;"></div>

                    <h3>${currentLocale.reports.monthly}</h3>
                    <p class="text-muted">${currentLocale.reports.monthly} analysis.</p>
                </div>
            </div>
            
            <div id="report-options" class="card mt-8 p-6 animate-fade-in" style="display: none;">
                <!-- Options will be injected here -->
            </div>
        </div>`;
}

window.showReportOptions = async (type) => {
    const container = document.getElementById('report-options');
    container.style.display = 'block';

    if (type === 'daily') {
        const products = await window.electronAPI.getProducts() || [];
        container.innerHTML = `
            <h3>${currentLocale.reports.options}: ${currentLocale.reports.daily}</h3>
            <div class="grid grid-cols-2 gap-4 mt-4">
                <div class="input-group">
                    <label>${currentLocale.reports.period || 'Date'}</label>
                    <input type="date" id="report-date" value="${new Date().toISOString().split('T')[0]}" class="search-input">
                </div>
                <div class="input-group">
                    <label>${currentLocale.analytics.product || 'Product'}</label>
                    <select id="report-product" class="search-input">
                        <option value="">${currentLocale.common.all || 'All Products'}</option>
                        ${products.map(p => `<option value="${p.id}">${p.name}</option>`).join('')}
                    </select>
                </div>
            </div>
            <button onclick="generateDailyReport()" class="btn btn-primary mt-6">${currentLocale.reports.generate}</button>`;
    } else if (type === 'monthly') {
        const products = await window.electronAPI.getProducts() || [];
        container.innerHTML = `
            <h3>${currentLocale.reports.options}: ${currentLocale.reports.monthly}</h3>
            <div class="input-group mt-4">
                <label>${currentLocale.analytics.product || 'Product'}</label>
                <select id="report-product-monthly" class="search-input">
                    <option value="">${currentLocale.common.all || 'All Products'}</option>
                    ${products.map(p => `<option value="${p.id}">${p.name}</option>`).join('')}
                </select>
            </div>
            <button onclick="generateMonthlyReport()" class="btn btn-primary mt-6">${currentLocale.reports.generate}</button>`;
    } else if (type === 'stock') {
        container.innerHTML = `
            <h3>${currentLocale.reports.options}: ${currentLocale.reports.stock}</h3>
            <div class="input-group mt-4 flex items-center gap-3">
                <input type="checkbox" id="stock-alerts-only" style="width: 20px; height: 20px;">
                <label for="stock-alerts-only">${currentLocale.reports.alerts_only || 'Alerts Only (Low/Depleted)'}</label>
            </div>
            <button onclick="generateStockReport()" class="btn btn-primary mt-6">${currentLocale.reports.generate}</button>`;
    } else if (type === 'expenses') {
        container.innerHTML = `
            <h3>${currentLocale.reports.options}: ${currentLocale.reports.expenses}</h3>
            <p class="text-muted mt-2">${currentLocale.reports.expenses} summary.</p>
            <button onclick="generateExpenseReport()" class="btn btn-primary mt-4">${currentLocale.reports.generate}</button>`;
    }

};

window.generateDailyReport = async () => {
    try {
        const date = document.getElementById('report-date').value;
        const productId = document.getElementById('report-product').value;
        const res = await window.electronAPI.getDailySales({ date, productId });
        const sales = res?.sales || [];
        const summary = res?.summary || [];

        if (!sales || sales.length === 0) return showToast(currentLocale.common.error + ": No sales found for this date.", "error");

        const doc = createPdfDoc();
        doc.setFontSize(18);
        doc.setTextColor(79, 70, 229);
        doc.text(`${currentLocale.reports.daily} - ${date}`, 14, 20);
        doc.setFontSize(10);
        doc.setTextColor(100);
        doc.text(`${currentLocale.receipt.date}: ${formatPdfDateTime(new Date())}`, 14, 28);

        const tableData = sales.map(s => [
            s.id,
            formatPdfTime(s.sale_date),
            s.product_names || 'N/A',
            s.cashier_name || 'Admin',
            formatPdfAmount(s.total_amount)
        ]);

        doc.autoTable({
            startY: 35,
            head: [['ID', currentLocale.receipt.date, currentLocale.analytics.product || 'Products', currentLocale.sales.cashier, currentLocale.sales.total]],
            body: tableData,
            foot: [['', '', '', 'TOTAL:', formatPdfAmount(sales.reduce((sum, s) => sum + s.total_amount, 0))]],
            theme: 'striped',
            headStyles: { fillColor: [79, 70, 229] },
            styles: { fontSize: 8 },
            columnStyles: { 2: { cellWidth: 60 } } // Give more space to product names
        });

        // Daily Product Summary Table
        if (summary.length > 0) {
            doc.setFontSize(14);
            doc.setTextColor(79, 70, 229);
            doc.text((currentLocale.reports.daily_summary || 'Daily Product Summary').toUpperCase(), 14, doc.lastAutoTable.finalY + 15);

            const summaryData = summary.map(p => [
                p.name,
                p.total_qty,
                formatPdfAmount(p.total_revenue)
            ]);

            doc.autoTable({
                startY: doc.lastAutoTable.finalY + 20,
                head: [[currentLocale.analytics.product || 'Product', currentLocale.analytics.units_sold || 'Total Quantity', currentLocale.analytics.revenue || 'Revenue']],
                body: summaryData,
                theme: 'grid',
                headStyles: { fillColor: [16, 185, 129] }
            });
        }

        const filePath = await window.electronAPI.saveReceipt(`Daily_Report_${date}`, pdfOutputBuffer(doc));
        if (filePath) window.electronAPI.openFile(filePath);
    } catch (e) {
        showToast((currentLocale.sales?.pdf_error || 'PDF Error: ') + e.message, 'error');
    }
};

window.generateStockReport = async () => {
    try {
        let products = await window.electronAPI.getProducts() || [];
        const alertsOnly = document.getElementById('stock-alerts-only')?.checked;
        if (alertsOnly) {
            products = products.filter(p => p.quantity <= p.low_stock_threshold);
        }

        if (products.length === 0) return showToast(currentLocale.common.error + ": No items to report.", "error");

        const doc = createPdfDoc();

        doc.setFontSize(18);
        doc.setTextColor(79, 70, 229);
        doc.text(currentLocale.reports.stock.toUpperCase(), 105, 20, { align: 'center' });

        doc.setFontSize(10);
        doc.setTextColor(100);
        doc.text(`${currentLocale.settings.shop}: ${currentSettings.name}`, 14, 30);
        doc.text(`${currentLocale.receipt.date}: ${formatPdfDateTime(new Date())}`, 14, 35);

        const body = products.map(p => {
            let status = currentLocale.inventory.in_stock;
            if (p.quantity === 0) status = currentLocale.inventory.out_of_stock;
            else if (p.quantity <= p.low_stock_threshold) status = currentLocale.inventory.low_stock_pill;
            return [p.name, p.category_name || currentLocale.receipt.unknown, p.quantity, formatPdfNumber(p.selling_price), status];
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

        const filePath = await window.electronAPI.saveReceipt(`Stock_Report`, pdfOutputBuffer(doc));
        if (filePath) window.electronAPI.openFile(filePath);
    } catch (e) {
        showToast((currentLocale.sales?.pdf_error || 'PDF Error: ') + e.message, 'error');
    }
};

window.generateExpenseReport = async () => {
    try {
        const expenses = await window.electronAPI.getExpenses();
        const doc = createPdfDoc();
        doc.setFontSize(18);
        doc.text(currentLocale.reports.expenses, 14, 20);

        const tableData = expenses.map(e => [
            formatPdfDate(e.expense_date),
            e.description,
            e.category || 'General',
            formatPdfAmount(e.amount)
        ]);

        doc.autoTable({
            startY: 35,
            head: [[currentLocale.expenses.date, currentLocale.expenses.description, currentLocale.expenses.category, currentLocale.expenses.amount]],
            body: tableData,
            foot: [['', '', 'TOTAL:', formatPdfAmount(expenses.reduce((sum, e) => sum + e.amount, 0))]],
            theme: 'grid'
        });

        const filePath = await window.electronAPI.saveReceipt(`Expense_Report`, pdfOutputBuffer(doc));
        if (filePath) window.electronAPI.openFile(filePath);
    } catch (e) {
        showToast((currentLocale.sales?.pdf_error || 'PDF Error: ') + e.message, 'error');
    }
};

window.generateMonthlyReport = async () => {
    try {
        const sel = document.getElementById('report-product-monthly');
        const productId = sel?.value;
        const productName = productId ? sel.options[sel.selectedIndex].text : null;

        const data = await window.electronAPI.getMonthlyReportData(productId);
        if (!data) return alert(currentLocale.common.error);

        const doc = createPdfDoc();
        doc.setFontSize(22);
        doc.setTextColor(79, 70, 229);
        doc.text(currentLocale.reports.monthly.toUpperCase(), 105, 25, { align: 'center' });

        doc.setDrawColor(200);
        doc.line(20, 35, 190, 35);

        doc.setFontSize(12);
        doc.setTextColor(100);
        doc.text(`${currentLocale.settings.shop}: ${currentSettings.name}`, 20, 45);
        doc.text(`${currentLocale.reports.period}: ${data.period}`, 20, 52);
        if (productName) {
            doc.setFont('helvetica', 'bold');
            doc.text(`${currentLocale.analytics.product || 'Product'}: ${productName}`, 20, 59);
            doc.setFont('helvetica', 'normal');
            doc.text(`${currentLocale.receipt.date}: ${formatPdfDateTime(new Date())}`, 20, 66);
        } else {
            doc.text(`${currentLocale.receipt.date}: ${formatPdfDateTime(new Date())}`, 20, 59);
        }

        // Summary Boxes
        doc.setFillColor(245, 247, 250);
        doc.roundedRect(20, 70, 80, 40, 3, 3, 'F');
        doc.roundedRect(110, 70, 80, 40, 3, 3, 'F');

        doc.setTextColor(0);
        doc.setFontSize(10);
        doc.text(currentLocale.analytics.sales.toUpperCase(), 25, 80);
        doc.setFontSize(16);
        doc.text(formatPdfAmount(data.totalSales), 25, 95);

        doc.setFontSize(10);
        doc.text(currentLocale.analytics.profit.toUpperCase(), 115, 80);
        doc.setFontSize(16);
        doc.setTextColor(16, 185, 129);
        doc.text(formatPdfAmount(data.netProfit), 115, 95);

        // Details Table
        doc.autoTable({
            startY: 120,
            head: [[currentLocale.reports.indicator, currentLocale.reports.value]],
            body: [
                [currentLocale.analytics.transactions, data.transactionCount],
                [currentLocale.analytics.expenses, formatPdfAmount(data.totalExpenses)],
                [currentLocale.reports.top_category, data.topCategory ? data.topCategory.name : 'N/A'],
                [currentLocale.reports.margin, `${((data.netProfit / (data.totalSales || 1)) * 100).toFixed(1)}%`]
            ],
            theme: 'striped',
            headStyles: { fillColor: [79, 70, 229] }
        });

        // Product Breakdown Table
        doc.setFontSize(14);
        doc.setTextColor(79, 70, 229);
        doc.text((currentLocale.reports.product_breakdown || 'Product Breakdown').toUpperCase(), 20, doc.lastAutoTable.finalY + 15);

        const productBody = (data.products || []).map(p => [
            p.name,
            p.qty_sold,
            formatPdfAmount(p.revenue)
        ]);

        doc.autoTable({
            startY: doc.lastAutoTable.finalY + 20,
            head: [[currentLocale.analytics.product || 'Product', currentLocale.analytics.units_sold || 'Quantity Sold', currentLocale.analytics.revenue || 'Revenue']],
            body: productBody,
            theme: 'grid',
            headStyles: { fillColor: [16, 185, 129] }
        });

        const filePath = await window.electronAPI.saveReceipt(`Bilan_Mensuel_${new Date().toISOString().split('T')[0]}`, pdfOutputBuffer(doc));

        if (filePath) {
            window.electronAPI.openFile(filePath);
            // Update last report date
            const now = Date.now();
            await window.electronAPI.saveSetting('last_monthly_report', now.toString());
            currentSettings.last_monthly_report = now.toString();
            showToast(currentLocale.common.success, "success");
        }
    } catch (e) {
        showToast((currentLocale.sales?.pdf_error || 'PDF Error: ') + e.message, 'error');
    }
};

async function checkMonthlyReport() {
    let lastReportDate = parseInt(currentSettings.last_monthly_report) || 0;
    const now = Date.now();

    if (lastReportDate === 0) {
        // First run ever: set last report date to now so they get notified in 30 days
        await window.electronAPI.saveSetting('last_monthly_report', now.toString());
        currentSettings.last_monthly_report = now.toString();
        return;
    }

    const thirtyDaysInMs = 30 * 24 * 60 * 60 * 1000;
    if (now - lastReportDate >= thirtyDaysInMs) {
        setTimeout(() => {
            addNotification({
                id: 'monthly-report-alert',
                title: currentLocale.notifications?.monthly_report_title || "Bilan Mensuel Prêt",
                message: currentLocale.notifications?.monthly_report_msg || "Il est temps de générer votre rapport des 30 derniers jours.",
                supplierName: currentLocale.notifications?.bi_system || "Système BI",
                supplierId: null
            });
        }, 2000);
    }
}


function setupEventListeners() {
    // Activation & Setup
    const btnActivate = document.getElementById('btn-activate');
    if (btnActivate) btnActivate.onclick = async () => {
        const key = document.getElementById('license-key').value;
        const uuid = document.getElementById('setup-uuid').value;
        if (!key) return showToast(currentLocale.settings.enter_key || "Veuillez entrer une clé", "error");

        const res = await window.electronAPI.activateLicense({ key, uuid });
        if (res.success) {
            const status = await window.electronAPI.checkAppStatus();
            if (status.hasMaster) {
                showToast(currentLocale.settings.license_activated_welcome || "Licence activée ! Bon retour.", "success");
                init(); // Will automatically show login screen
            } else {
                document.getElementById('setup-step-1').style.display = 'none';
                document.getElementById('setup-step-2').style.display = 'block';
                showToast(currentLocale.settings.license_activated || "Licence activée avec succès", "success");
            }
        } else {
            showToast(res.error, "error");
        }
    };

    const setupForm = document.getElementById('setup-form');
    if (setupForm) setupForm.onsubmit = async (e) => {
        e.preventDefault();
        const storeName = document.getElementById('setup-store-name').value;
        const username = document.getElementById('setup-username').value;
        const password = document.getElementById('setup-password').value;

        const res = await window.electronAPI.setupApp({ storeName, username, password });
        if (res.success) {
            showToast(currentLocale.settings.setup_complete || "Installation terminée !", "success");
            init(); // Re-initialize to show login screen
        } else {
            showToast(res.error, "error");
        }
    };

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
                updateUserBadgeUI();
                showScreen('app-shell');
                await switchView('sales');
                showToast(`${currentLocale.common.success}, ${currentUser.username}!`, 'success');
            } else {
                err.textContent = res.error;
                err.style.display = 'block';
            }
        } catch (e) {
            err.textContent = currentLocale.login.connection_error || "Erreur de connexion.";
            err.style.display = 'block';
        }
    };

    function updateUserBadgeUI() {
        if (!currentUser) return;
        const nameEl = document.getElementById('current-username');
        const roleEl = document.getElementById('current-role');
        const avatarEl = document.getElementById('current-user-avatar');
        if (nameEl) nameEl.textContent = currentUser.username || 'Admin';
        if (roleEl) {
            roleEl.textContent = currentUser.role === 'master' ? 'Administrateur' : (currentUser.role === 'cashier' ? 'Caissier' : 'Utilisateur');
        }
        if (avatarEl) {
            const initials = (currentUser.username || 'AD').substring(0, 2).toUpperCase();
            avatarEl.textContent = initials;
        }
    }
    document.querySelectorAll('.nav-item').forEach(i => i.onclick = () => switchView(i.dataset.view));
    const lo = document.getElementById('btn-logout');
    if (lo) lo.onclick = () => {
        currentUser = null;
        if (idleTimer) clearTimeout(idleTimer);
        // cart = []; // REMOVED: Keep cart on logout as per user request
        saveCart();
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

window.handleImportInventory = async () => {
    try {
        const res = await window.electronAPI.importInventory();
        if (!res) return;
        if (res.success) {
            window.showToast('✅ ' + (res.imported || 0) + ' produit(s) importé(s) avec succès', 'success');
            await renderInventory();
        } else if (res.error && res.error !== 'User cancelled') {
            window.showToast('❌ ' + (res.error || 'Erreur lors de l\'importation'), 'error');
        }
    } catch (err) {
        window.showToast('❌ ' + err.message, 'error');
    }
};

window.showProductModal = async (id = null) => {
    let p = { name: '', category_name: '', selling_price: 0, cost_price: 0, quantity: 0, low_stock_threshold: 5, supplier_id: null };
    if (id) {
        const products = await window.electronAPI.getProducts();
        p = products.find(x => x.id === id) || p;
    }

    const isMaster = currentUser?.role === 'master';

    // --- Read-only view for cashiers ---
    if (!isMaster && id) {
        const suppliers = await window.electronAPI.getSuppliers() || [];
        const supplierName = suppliers.find(s => s.id === p.supplier_id)?.name || '—';
        const currency = currentSettings.currency || 'XAF';

        let statusText = 'En stock';
        let statusClass = 'status-in-stock';
        if (p.quantity === 0) { statusText = 'Rupture de stock'; statusClass = 'status-out-of-stock'; }
        else if (p.quantity <= (p.low_stock_threshold || 0)) { statusText = 'Stock faible'; statusClass = 'status-low-stock'; }

        const html = `
            <div class="modal-header"><h3>Détails du produit</h3><button onclick="closeModal()" class="close-btn">&times;</button></div>
            <div class="p-6">
                <div style="display: flex; flex-direction: column; gap: 14px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; padding-bottom: 12px; border-bottom: 1px solid var(--border-subtle);">
                        <div>
                            <div style="font-size: 1.2rem; font-weight: 700; color: var(--text-main);">${p.name}</div>
                            <div style="font-size: 0.85rem; color: var(--text-muted); margin-top: 2px;">${p.category_name || 'Sans catégorie'}</div>
                        </div>
                        <span class="status-pill ${statusClass}"><span class="status-dot"></span>${statusText}</span>
                    </div>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
                        <div style="background: var(--bg-main); border-radius: 8px; padding: 12px;">
                            <div style="font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); margin-bottom: 4px;">Prix de vente</div>
                            <div style="font-size: 1.1rem; font-weight: 600; color: var(--primary);">${(p.selling_price || 0).toLocaleString('fr-FR')} ${currency}</div>
                        </div>
                        <div style="background: var(--bg-main); border-radius: 8px; padding: 12px;">
                            <div style="font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); margin-bottom: 4px;">Stock disponible</div>
                            <div style="font-size: 1.1rem; font-weight: 600; color: ${p.quantity === 0 ? 'var(--danger)' : 'var(--text-main)'};">${p.quantity} unités</div>
                        </div>
                        <div style="background: var(--bg-main); border-radius: 8px; padding: 12px;">
                            <div style="font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); margin-bottom: 4px;">Seuil d'alerte</div>
                            <div style="font-size: 1.1rem; font-weight: 600;">${p.low_stock_threshold || 0} unités</div>
                        </div>
                        <div style="background: var(--bg-main); border-radius: 8px; padding: 12px;">
                            <div style="font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); margin-bottom: 4px;">Fournisseur</div>
                            <div style="font-size: 1.1rem; font-weight: 600;">${supplierName}</div>
                        </div>
                        <div style="background: var(--bg-main); border-radius: 8px; padding: 12px; grid-column: 1 / -1;">
                            <div style="font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); margin-bottom: 4px;">${currentLocale.inventory?.barcode || 'Code-barres'}</div>
                            <div style="font-size: 1.1rem; font-weight: 600; font-family: monospace; color: var(--text-main);">${p.barcode || '—'}</div>
                        </div>
                    </div>
                    <div style="margin-top: 4px; padding: 10px 14px; background: var(--warning-light); border-radius: 8px; border-left: 3px solid var(--warning); font-size: 0.82rem; color: var(--text-muted);">
                        <strong style="color: var(--text-main);">⚠ Accès restreint</strong> — La modification de l'inventaire est réservée à l'administrateur.
                    </div>
                </div>
                <div style="display: flex; gap: 10px; margin-top: 20px;">
                    ${p.barcode ? `<button onclick="closeModal(); printProductBarcodeLabel(${p.id})" class="btn btn-outline" style="flex: 1;">${currentLocale.inventory?.print_barcode || 'Imprimer Code-barres'}</button>` : ''}
                    <button onclick="closeModal()" class="btn btn-primary" style="flex: 1;">Fermer</button>
                </div>
            </div>
        `;
        const m = document.getElementById('modal-container');
        document.getElementById('modal-content').innerHTML = html;
        m.style.display = 'flex';
        return;
    }

    // --- Full editable form for masters ---
    const suppliers = await window.electronAPI.getSuppliers() || [];

    const html = `
        <div class="modal-header"><h3>${id ? currentLocale.common.edit : currentLocale.inventory.add}</h3><button onclick="closeModal()" class="close-btn">&times;</button></div>
        <form onsubmit="saveProduct(event, ${id})" class="p-6">
            <div class="grid grid-cols-2 gap-4">
                <div class="input-group col-span-2">
                    <label>${currentLocale.inventory.name}</label>
                    <input type="text" id="m-name" value="${p.name}" required>
                </div>
                <div class="input-group col-span-2">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                        <label style="margin-bottom: 0;">${currentLocale.inventory.barcode || 'Code-barres'}</label>
                        <button type="button" class="btn btn-outline" style="padding: 2px 8px; font-size: 0.75rem; line-height: 1.2;" onclick="generateProductBarcode()">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align: -1px;"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
                            ${currentLocale.inventory.generate_barcode || 'Générer'}
                        </button>
                    </div>
                    <input type="text" id="m-barcode" value="${p.barcode || ''}" placeholder="${currentLocale.inventory.scan_barcode || 'Scanner ou saisir un code...'}">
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
                    <label>${currentLocale.inventory.cost} (${currentSettings.currency || 'XAF'})</label>
                    <input type="number" id="m-cost" value="${p.cost_price}" min="0">
                </div>
                <div class="input-group">
                    <label>${currentLocale.inventory.selling} (${currentSettings.currency || 'XAF'})</label>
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

window.generateProductBarcode = () => {
    const barcodeInput = document.getElementById('m-barcode');
    if (barcodeInput) {
        barcodeInput.value = generateRandomBarcodeString();
        showToast('Nouveau code-barres généré', 'info');
    }
};

window.saveProduct = async (e, id) => {
    e.preventDefault();
    // Security guard: cashiers cannot save product changes
    if (currentUser?.role !== 'master') {
        showToast('Accès refusé — seul un administrateur peut modifier l\'inventaire.', 'error');
        return;
    }
    const barcodeInput = document.getElementById('m-barcode');
    const barcodeVal = barcodeInput ? barcodeInput.value.trim() : null;

    const product = {
        id,
        name: document.getElementById('m-name').value,
        category_name: document.getElementById('m-category').value,
        cost_price: parseFloat(document.getElementById('m-cost').value) || 0,
        selling_price: parseFloat(document.getElementById('m-price').value) || 0,
        quantity: parseInt(document.getElementById('m-qty').value) || 0,
        low_stock_threshold: parseInt(document.getElementById('m-threshold').value) || 5,
        supplier_id: document.getElementById('m-supplier')?.value || null,
        barcode: barcodeVal || null
    };
    const res = await window.electronAPI.saveProduct(product);
    if (res.success) {
        closeModal();
        renderInventory();
    } else {
        showToast(currentLocale.common.error + ": " + res.error, "error");
    }
};

window.printProductBarcodeLabel = async (id) => {
    try {
        const products = await window.electronAPI.getProducts();
        const p = products.find(x => x.id === id);
        if (!p) return;

        if (!p.barcode) {
            showToast('Ce produit n\'a pas de code-barres. Veuillez en configurer un d\'abord.', 'warning');
            if (currentUser?.role === 'master') {
                showProductModal(p.id);
            }
            return;
        }

        const barcodeDataUrl = generateBarcodeDataUrl(p.barcode, {
            width: 2,
            height: 40,
            fontSize: 12,
            displayValue: true
        });

        const currency = currentSettings.currency || 'XAF';

        const html = `
            <div class="modal-header">
                <h3>${currentLocale.inventory?.barcode_label_title || 'Étiquette Code-barres'}</h3>
                <button onclick="closeModal()" class="close-btn">&times;</button>
            </div>
            <div class="p-6 text-center" style="display: flex; flex-direction: column; align-items: center; gap: 16px;">
                <div style="background: #ffffff; border: 2px dashed var(--border); border-radius: 8px; padding: 18px 24px; width: 100%; max-width: 320px; color: #000000; box-shadow: var(--shadow);">
                    <div style="font-weight: 700; font-size: 1.1rem; margin-bottom: 2px;">${p.name}</div>
                    <div style="font-size: 0.8rem; color: #64748b; margin-bottom: 10px;">${currentSettings.name || 'Store'}</div>
                    ${barcodeDataUrl ? `<img src="${barcodeDataUrl}" style="max-width: 100%; height: auto; display: block; margin: 0 auto;">` : '<div style="color: red;">Erreur code-barres</div>'}
                    <div style="font-size: 1.25rem; font-weight: 800; color: #000000; margin-top: 8px;">${(p.selling_price || 0).toLocaleString('fr-FR')} ${currency}</div>
                </div>
                <div style="display: flex; gap: 10px; width: 100%; max-width: 320px;">
                    <button onclick="closeModal()" class="btn btn-outline" style="flex: 1;">Fermer</button>
                    <button onclick="generateProductBarcodePdf(${p.id})" class="btn btn-primary" style="flex: 2;">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align: -2px; margin-right: 4px;">
                            <path d="M6 9V2h12v7"></path>
                            <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
                            <rect x="6" y="14" width="12" height="8"></rect>
                        </svg>
                        ${currentLocale.common?.print || 'Imprimer PDF'}
                    </button>
                </div>
            </div>
        `;
        const m = document.getElementById('modal-container');
        document.getElementById('modal-content').innerHTML = html;
        m.style.display = 'flex';
    } catch (err) {
        showToast('Erreur: ' + err.message, 'error');
    }
};

window.generateProductBarcodePdf = async (id) => {
    try {
        const products = await window.electronAPI.getProducts();
        const p = products.find(x => x.id === id);
        if (!p || !p.barcode) return;

        const barcodeDataUrl = generateBarcodeDataUrl(p.barcode, {
            width: 2,
            height: 40,
            fontSize: 10,
            displayValue: true
        });
        if (!barcodeDataUrl) {
            showToast('Erreur génération code-barres', 'error');
            return;
        }

        // Create a compact 60mm x 40mm standard barcode label PDF
        const doc = createPdfDoc({ unit: 'mm', format: [60, 40] });
        const currency = currentSettings.currency || 'XAF';

        // Product Name
        doc.setFontSize(9);
        doc.setFont('Helvetica', 'bold');
        const cleanName = (p.name || '').substring(0, 26);
        doc.text(cleanName, 30, 6, { align: 'center' });

        // Store Name
        doc.setFontSize(7);
        doc.setFont('Helvetica', 'normal');
        doc.text(currentSettings.name || 'Store', 30, 10, { align: 'center' });

        // Barcode Image (width: 46mm, height: 18mm)
        doc.addImage(barcodeDataUrl, 'PNG', 7, 12, 46, 18);

        // Price
        doc.setFontSize(10);
        doc.setFont('Helvetica', 'bold');
        doc.text(`${formatPdfAmount(p.selling_price || 0, currency)}`, 30, 35, { align: 'center' });

        const fileName = `Barcode_${p.barcode}_${p.id}`;
        const filePath = await window.electronAPI.saveReceipt(fileName, pdfOutputBuffer(doc));
        if (filePath) {
            await window.electronAPI.openFile(filePath);
        }
    } catch (err) {
        showToast('Erreur PDF: ' + err.message, 'error');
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
    saveNotifications();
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
    saveNotifications();
    updateNotifUI();
};

window.clearNotifications = () => {
    notifications = [];
    saveNotifications();
    updateNotifUI();
};

window.treatNotification = async (id) => {
    const notif = notifications.find(n => n.id === id);
    if (!notif) return;

    if (id === 'monthly-report-alert' || notif.id === 'monthly-report-alert') {
        await generateMonthlyReport();
        notifications = notifications.filter(n => n.id !== id && n.id !== 'monthly-report-alert');
        saveNotifications();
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
        saveNotifications();
        updateNotifUI();

        const dropdown = document.getElementById('notif-dropdown');
        if (dropdown) dropdown.style.display = 'none';
    }
};

window.showRecoveryModal = async (e) => {
    e.preventDefault();
    const mid = await window.electronAPI.getMachineId();

    const html = `
        <div class="modal-header"><h3>${currentLocale.login.recovery_title}</h3><button onclick="closeModal()" class="close-btn">&times;</button></div>
        <div class="p-6">
            <p class="text-muted mb-4" style="font-size: 0.9rem;">${currentLocale.login.recovery_msg}</p>
            <div class="input-group mb-4">
                <label>Machine ID</label>
                <input type="text" value="${mid}" readonly style="background: var(--bg-muted); font-family: monospace;">
            </div>
            <form onsubmit="performMasterReset(event, '${mid}')">
                <div class="input-group mb-4">
                    <label>${currentLocale.login.reset_key_label}</label>
                    <input type="password" id="reset-key" required placeholder="XXXXX-XXXXX-XXXXX-RESET-XXXXX">
                </div>
                <div class="input-group mb-4">
                    <label>${currentLocale.login.new_master_pass}</label>
                    <input type="password" id="reset-new-pass" required placeholder="••••">
                </div>
                <button type="submit" class="btn btn-primary w-full mt-4">${currentLocale.common.save}</button>
            </form>
        </div>
    `;
    const m = document.getElementById('modal-container');
    document.getElementById('modal-content').innerHTML = html;
    m.style.display = 'flex';
};

window.performMasterReset = async (e, mid) => {
    e.preventDefault();
    const key = document.getElementById('reset-key').value;
    const newPassword = document.getElementById('reset-new-pass').value;

    const res = await window.electronAPI.resetMasterPassword({ key, uuid: mid, newPassword });
    if (res.success) {
        closeModal();
        showToast(currentLocale.common.success, "success");
    } else {
        showToast(currentLocale.common.error + ": " + res.error, "error");
    }
};

window.togglePasswordVisibility = () => {
    const pwdInput = document.getElementById('password');
    const eyeIcon = document.getElementById('eye-icon');
    if (!pwdInput) return;
    if (pwdInput.type === 'password') {
        pwdInput.type = 'text';
        if (eyeIcon) {
            eyeIcon.innerHTML = `
                <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"></path>
                <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"></path>
                <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"></path>
                <line x1="2" y1="2" x2="22" y2="22"></line>`;
        }
    } else {
        pwdInput.type = 'password';
        if (eyeIcon) {
            eyeIcon.innerHTML = `
                <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"></path>
                <circle cx="12" cy="12" r="3"></circle>`;
        }
    }
};

window.copySupportText = (text) => {
    navigator.clipboard.writeText(text).then(() => {
        showToast("Numéro copié dans le presse-papiers !", "success");
    }).catch(() => {
        showToast(text, "info");
    });
};

init();



