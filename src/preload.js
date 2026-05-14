const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    // Localization
    getLocale: (lang) => ipcRenderer.invoke('get-locale', lang),
    
    // Settings
    getSettings: () => ipcRenderer.invoke('get-settings'),
    saveSetting: (key, value) => ipcRenderer.send('save-setting', { key, value }),
    
    // Licensing & Setup
    getMachineId: () => ipcRenderer.invoke('get-machine-id'),
    refreshMachineId: () => ipcRenderer.invoke('refresh-machine-id'),
    checkAppStatus: () => ipcRenderer.invoke('check-app-status'),

    activateLicense: (data) => ipcRenderer.invoke('activate-license', data),
    resetMasterPassword: (data) => ipcRenderer.invoke('reset-master-password', data),
    setupApp: (data) => ipcRenderer.invoke('setup-app', data),

    
    // Authentication
    login: (credentials) => ipcRenderer.invoke('login', credentials),
    getUsers: () => ipcRenderer.invoke('get-users'),
    addUser: (data) => ipcRenderer.invoke('add-user', data),
    deleteUser: (id) => ipcRenderer.invoke('delete-user', id),
    updateUserPassword: (data) => ipcRenderer.invoke('update-user-password', data),
    saveUserPreference: (data) => ipcRenderer.invoke('save-user-preference', data),
    
    // Inventory
    getCategories: () => ipcRenderer.invoke('get-categories'),
    addCategory: (name) => ipcRenderer.invoke('add-category', name),
    getProducts: (filters) => ipcRenderer.invoke('get-products', filters),
    saveProduct: (product) => ipcRenderer.invoke('save-product', product),
    deleteProduct: (id) => ipcRenderer.invoke('delete-product', id),
    
    // Sales
    completeSale: (data) => ipcRenderer.invoke('complete-sale', data),
    getSalesHistory: () => ipcRenderer.invoke('get-sales-history'),
    getSaleDetails: (id) => ipcRenderer.invoke('get-sale-details', id),
    
    // Analytics
    getAnalyticsSummary: () => ipcRenderer.invoke('get-analytics-summary'),
    getSalesChartData: () => ipcRenderer.invoke('get-sales-chart-data'),
    getAdvancedAnalytics: () => ipcRenderer.invoke('get-advanced-analytics'),
    getCategoryAnalytics: () => ipcRenderer.invoke('get-category-analytics'),
    getCashierPerformance: () => ipcRenderer.invoke('get-cashier-performance'),
    getProductVelocity: () => ipcRenderer.invoke('get-product-velocity'),
    
    // Expenses
    getExpenses: () => ipcRenderer.invoke('get-expenses'),
    addExpense: (expense) => ipcRenderer.invoke('add-expense', expense),
    deleteExpense: (id) => ipcRenderer.invoke('delete-expense', id),
    
    // Reports
    getDailySales: (date) => ipcRenderer.invoke('get-daily-sales', date),
    getLowStockReport: () => ipcRenderer.invoke('get-low-stock-report'),
    getMonthlyReportData: (productId) => ipcRenderer.invoke('get-monthly-report-data', productId),
    
    // Suppliers
    getSuppliers: () => ipcRenderer.invoke('get-suppliers'),
    saveSupplier: (supplier) => ipcRenderer.invoke('save-supplier', supplier),
    deleteSupplier: (id) => ipcRenderer.invoke('delete-supplier', id),
    
    // Security
    onSecurityLock: (callback) => ipcRenderer.on('security-lock', (event, reason) => callback(reason)),
    
    // File Management
    saveReceipt: (id, buffer) => ipcRenderer.invoke('save-receipt', { id, buffer }),
    openFile: (filePath) => ipcRenderer.invoke('open-file', filePath),
    backupDatabase: () => ipcRenderer.invoke('backup-database')
});
