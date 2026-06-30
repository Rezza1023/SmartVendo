// ==================== GLOBAL CONFIGURATION ====================
const CONFIG = {
    // Points configuration
    POINTS_PER_PAPER: 2,
    POINTS_PER_PLASTIC: 15,

    
    // Auto-logout timers (in seconds)
    inactivityTimeout: 120,
    warningTimeout: 30,
    sessionTimeout: 7200,
    
    // Storage keys
    storagePrefix: 'sv_',
    
    // Socket.IO connection
    socketIoUrl: 'http://' + window.location.hostname + ':5000',  // Socket.IO server
    reconnectInterval: 3000,
    maxReconnectAttempts: 5
};

// ==================== GLOBAL VARIABLES ====================
let logoutWarningInterval = null;
let inactivityTimer = null;
let warningTimer = null;
let socket = null;
let socketConnected = false;
let reconnectAttempts = 0;
let messageHandlers = {};
let wsMessageHandlers = [];
let wsHandlerId = 0;

// ==================== SOCKET.IO COMMUNICATION ====================
/**
 * Initialize Socket.IO connection to Raspberry Pi
 */
// In all HTML files, update the WebSocket connection code
function initWebSocket() {
    if (window.socketInitializing || (socket && socket.connected)) {
        console.log('[WS] Already initializing or connected');
        return;
    }

     window.socketInitializing = true;
    console.log('[Socket.IO] Initializing Socket.IO connection...');
    
    // Get the current host and protocol
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host; // This will be "localhost:5000"
    
    // For Socket.IO, we connect to the same host
    const socketUrl = `${protocol}//${host}`;
    console.log('[WS] Connecting to:', socketUrl);
    
   socket = io(socketUrl, {
    transports: ['websocket'],
    reconnection: true,
    reconnectionAttempts: Infinity,  // Keep trying forever
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 60000,  // 60 second timeout
    pingTimeout: 60000,  // 60 seconds
    pingInterval: 25000,  // 25 seconds
    forceNew: false,
    multiplex: false,
    autoConnect: true,
    closeOnBeforeunload: false
});

let connectionState = {
    isConnected: false,
    lastActivity: null,
    pendingMessages: []
};

   socket.on('connect', function() {
    console.log('[WS] Connected to server');
    connectionState.isConnected = true;
    connectionState.lastActivity = Date.now();
    
    // Send any pending messages
    if (connectionState.pendingMessages.length > 0) {
        connectionState.pendingMessages.forEach(msg => {
            socket.emit('message', msg);
        });
        connectionState.pendingMessages = [];
    }
});


 socket.on('disconnect', function(reason) {
    console.log('[WS] Disconnected:', reason);
    connectionState.isConnected = false;
    
    // Auto-reconnect is handled by Socket.IO
});

    socket.on('connect_error', function(error) {
        console.error('[WS] Connection error:', error);
        window.socketInitializing = false;
        if (window.updateConnectionStatus) {
            updateConnectionStatus(false);
        }
    });

    socket.on('message', function(data) {
        console.log('[WS] Message received:', data);
        
        // Call all registered message handlers
        wsMessageHandlers.forEach(handler => {
            try {
                handler.func(data);
            } catch (error) {
                console.error('Error in message handler:', error);
            }
        });
        
        // Also call the global handler if defined
        if (window.handleWebSocketMessage) {
            window.handleWebSocketMessage(data);
        }
    });

    // Handle navigation events from server
    socket.on('navigate_to', function(path) {
        console.log('[WS] Navigate to:', path);
        window.location.href = path;
    });

    // Handle shredding start/stop
    socket.on('message', function(data) {
        if (data === 'STARTSHREDDING') {
            console.log('[WS] Shredding started');
            window.location.href = '/shredding';
        } else if (data === 'STOPSHREDDING') {
            console.log('[WS] Shredding stopped');
            if (window.location.pathname === '/shredding') {
                window.location.href = '/';
            }
        }
    });

    socket.on('error', function(error) {
        console.error('[WS] Error:', error);
    });
}

// Listen for reward updates
if (window.socket) {
    window.socket.on('reward_updated', function(data) {
        console.log('[Dashboard] Reward updated:', data);
        
        // Update localStorage cache
        updateRewardCache(data);
        
        // Refresh UI
        updateRedeemOptionsWithStock();
        
        showMessage('info', 'Item Updated', 
            `${data.display_name} has been updated. Price: ${data.cost} points`);
    });
    
    window.socket.on('refresh_dashboard', function() {
        console.log('[Dashboard] Force refresh received');
        location.reload(); // Simple refresh for now
    });
}

/**
 * Handle WebSocket messages
 */
function handleWebSocketMessage(message) {
    // Broadcast to all registered handlers
    Object.keys(messageHandlers).forEach(handler => {
        if (typeof messageHandlers[handler] === 'function') {
            messageHandlers[handler](message);
        }
    });
    
    // Also trigger global event
    const event = new CustomEvent('websocket-message', { detail: message });
    window.dispatchEvent(event);
    
    // Handle specific message types
    if (message.startsWith('RFID_LOGIN_OK:')) {
        try {
            const userData = JSON.parse(message.replace('RFID_LOGIN_OK:', ''));
            console.log('[WS] Login data received:', userData);
            
            // Store user data with ALL fields
            const userToStore = {
                rfid_uid: userData.rfid_uid || userData.uid,
                student_id: userData.student_id,
                email: userData.email,
                name: userData.name || `User ${userData.student_id}`,
                balance: userData.balance || 0.0,
                expiration_date: userData.expiration_date,
                last_login: userData.last_login
            };
            
            console.log('[WS] Storing user data:', userToStore);
            localStorage.setItem('sv_current_user', JSON.stringify(userToStore));
            
            if (window.handleSuccessfulLogin) {
                window.handleSuccessfulLogin(userData);
            }
        } catch (e) {
            console.error('[WS] Error parsing login data:', e);
        }
    }
    else if (message.startsWith('RFID_LOGIN_EXPIRED:')) {
        const data = JSON.parse(message.replace('RFID_LOGIN_EXPIRED:', ''));
        if (window.showExpiredMessage) {
            window.showExpiredMessage(data);
        }
    }
    else if (message.startsWith('RFID_LOGIN_EXPIRING:')) {
        const data = JSON.parse(message.replace('RFID_LOGIN_EXPIRING:', ''));
        if (window.showExpiringMessage) {
            window.showExpiringMessage(data);
        }
    }
    else if (message.startsWith('RFID_UNREGISTERED:')) {
        const data = JSON.parse(message.replace('RFID_UNREGISTERED:', ''));
        if (window.showUnregisteredMessage) {
            window.showUnregisteredMessage(data);
        }
    }
    else if (message.startsWith('RFID_SIGNUP_OK:')) {
        const data = JSON.parse(message.replace('RFID_SIGNUP_OK:', ''));
        if (window.handleSignupSuccess) {
            window.handleSignupSuccess(data);
        }
    }
    else if (message === 'RFID_SIGNUP_FAIL' || message === 'RFID_LOGIN_FAIL') {
        if (window.showSignupFailMessage) {
            window.showSignupFailMessage();
        }
    }
    else if (message === 'RFID_SCAN_STARTED') {
        if (window.onRfidScanStarted) {
            window.onRfidScanStarted();
        }
    }
    else if (message.startsWith('ARDUINO:')) {
        const arduinoMessage = message.replace('ARDUINO:', '').trim();
        handleArduinoMessage(arduinoMessage);
    }
    else if (message.startsWith('DEPOSIT_VALID:')) {
        const item = message.replace('DEPOSIT_VALID:', '').trim();
        if (window.processSuccessfulDeposit) {
            window.processSuccessfulDeposit(item);
        }
    }
    else if (message.startsWith('DEPOSIT_INVALID:')) {
        const item = message.replace('DEPOSIT_INVALID:', '').trim();
        if (window.processInvalidDeposit) {
            window.processInvalidDeposit(item);
        }
    }
    else if (message === 'REDEEM_SUCCESS') {
        if (window.processRedeemSuccess) {
            window.processRedeemSuccess();
        }
    }
    else if (message === 'REDEEM_FAILED') {
        if (window.processRedeemFailed) {
            window.processRedeemFailed();
        }
    }
    else if (message === 'STARTSHREDDING') {
        console.log('[WS] Shredding started - navigating to shredding page');
        window.location.href = '/shredding';
    }
    else if (message === 'STOPSHREDDING') {
        console.log('[WS] Shredding stopped');
        if (window.location.pathname === '/shredding' || window.location.pathname.includes('shredding')) {
            window.location.href = '/';
        }
    }
}
/**
 * Send command to Arduino via Socket.IO
 */
// Send message to Arduino via server
window.sendToArduino = function(message) {
    return new Promise((resolve, reject) => {
        if (socket && socket.connected) {
            console.log('[WS] Sending:', message);
            socket.emit('message', message);
            resolve();
        } else {
            console.log('[WS] Queueing message (disconnected):', message);
            connectionState.pendingMessages.push(message);
            
            // Try to reconnect
            if (!socket || !socket.connected) {
                socket.connect();
            }
            
            // Still resolve so UI doesn't hang
            resolve();
        }
    });
};
function isConnected() {
    return socket && socket.connected;
}


/**
 * Register message handler
 */
function onWebSocketMessage(handlerFunc) {
    const id = ++wsHandlerId;
    wsMessageHandlers.push({ id, func: handlerFunc });
    return id;
}

function removeWebSocketMessage(handlerId) {
    wsMessageHandlers = wsMessageHandlers.filter(h => h.id !== handlerId);
}

function updateConnectionStatus(connected) {
    console.log('[Connection] Status:', connected ? 'Connected' : 'Disconnected');
}

function checkAuth() {
    const user = localStorage.getItem('sv_current_user');
    const session = localStorage.getItem('sv_current_session');
    
    if (!user || !session) {
        console.log('[Auth] No valid session found, redirecting to login');
        window.location.href = '/id-login';
        return false;
    }
    
    // Check if session is expired
    try {
        const userData = JSON.parse(user);
        if (userData.expiration_date) {
            const expDate = new Date(userData.expiration_date);
            const now = new Date();
            if (expDate < now) {
                console.log('[Auth] Session expired');
                localStorage.removeItem('sv_current_user');
                localStorage.removeItem('sv_current_session');
                window.location.href = '/id-login';
                return false;
            }
        }
    } catch (e) {
        console.error('[Auth] Error parsing user data:', e);
    }
    
    return true;
}

/**
 * Unregister message handler
 */
function offWebSocketMessage(handlerId) {
    delete messageHandlers[handlerId];
}

// ==================== CORE UTILITY FUNCTIONS ====================

/**
 * Get storage key with prefix
 */
function getStorageKey(key) {
    return CONFIG.storagePrefix + key;
}

/**
 * Set data to localStorage
 */
function setStorage(key, value) {
    try {
        localStorage.setItem(key, value);
        console.log(`[Storage] Set ${key} = ${value}`);
    } catch (e) {
        console.error(`[Storage] Error setting ${key}:`, e);
    }
}

/**
 * Get data from localStorage
 */
function getStorage(key, defaultValue = '') {
    try {
        return localStorage.getItem(key) || defaultValue;
    } catch (e) {
        console.error(`[Storage] Error getting ${key}:`, e);
        return defaultValue;
    }
}

/**
 * Remove data from localStorage
 */
function removeStorage(key) {
    localStorage.removeItem(getStorageKey(key));
}

/**
 * Clear all SmartVendo+ storage
 */
function clearAllStorage() {
    Object.keys(localStorage).forEach(key => {
        if (key.startsWith(CONFIG.storagePrefix)) {
            localStorage.removeItem(key);
        }
    });
}

/**
 * Show loading overlay
 */
function showLoading(message = 'Loading...') {
    const overlay = document.getElementById('loadingOverlay') || createLoadingOverlay();
    const textEl = overlay.querySelector('#loadingText') || overlay.querySelector('.loading-text');
    if (textEl) textEl.textContent = message;
    overlay.classList.add('show');
}

/**
 * Hide loading overlay
 */
function hideLoading() {
    const overlay = document.getElementById('loadingOverlay');
    if (overlay) overlay.classList.remove('show');
}

/**
 * Create loading overlay if it doesn't exist
 */
function createLoadingOverlay() {
    const overlay = document.createElement('div');
    overlay.id = 'loadingOverlay';
    overlay.className = 'loading-overlay';
    overlay.innerHTML = `
        <div class="loading-spinner"></div>
        <div class="loading-text" id="loadingText">Loading...</div>
    `;
    document.body.appendChild(overlay);
    
    // Add styles if not present
    if (!document.querySelector('#loading-styles')) {
        const style = document.createElement('style');
        style.id = 'loading-styles';
        style.textContent = `
            .loading-overlay {
                position: fixed;
                inset: 0;
                display: none;
                align-items: center;
                justify-content: center;
                background: rgba(22, 97, 14, 0.98);
                z-index: 10000;
                backdrop-filter: blur(15px);
                flex-direction: column;
                gap: 30px;
                animation: fadeIn 0.3s ease-out;
            }
            .loading-overlay.show { display: flex; }
            .loading-spinner {
                width: 50px;
                height: 50px;
                border: 4px solid rgba(255, 255, 255, 0.1);
                border-radius: 50%;
                border-top-color: white;
                animation: spin 1s linear infinite;
            }
            .loading-text {
                font-size: 20px;
                color: white;
                font-weight: 600;
            }
            @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes spin { to { transform: rotate(360deg); } }
        `;
        document.head.appendChild(style);
    }
    
    return overlay;
}

/**
 * Show message overlay
 */
function showMessage(type, title, text, options = {}) {
    const types = {
        success: { icon: '', color: '#16610e' },
        error: { icon: '', color: '#ff6b6b' },
        warning: { icon: '', color: '#ffb347' },
        info: { icon: '', color: '#3498db' }
    };
    
    const overlay = document.createElement('div');
    overlay.className = 'message-overlay';
    overlay.innerHTML = `
        <div class="message-box">
            <span class="message-icon">${types[type].icon}</span>
            <h2 class="message-title">${title}</h2>
            <p class="message-text">${text}</p>
            ${options.buttons ? options.buttons : '<button class="continue-btn">OK</button>'}
        </div>
    `;
    
    document.body.appendChild(overlay);
    
    // Add animation
    setTimeout(() => overlay.classList.add('show'), 10);
    
    // Add click handler
    overlay.addEventListener('click', function(e) {
        if (e.target.classList.contains('continue-btn') || e.target === overlay) {
            overlay.remove();
            if (options.onClose) options.onClose();
        }
    });
    
    // Add keyboard handler
    const keyHandler = (e) => {
        if (e.key === 'Escape' || e.key === 'Enter') {
            overlay.remove();
            if (options.onClose) options.onClose();
            document.removeEventListener('keydown', keyHandler);
        }
    };
    document.addEventListener('keydown', keyHandler);
}

/**
 * Navigate to page with loading
 */
function navigateTo(page) {
    showLoading(`Loading ${page}...`);
    setTimeout(() => {
        window.location.href = `${page}.html`;
    }, 300);
}

// ==================== ARDUINO MESSAGE HANDLING ====================

/**
 * Handle Arduino-specific messages
 */

function handleArduinoMessage(message) {
    console.log('[Arduino Message]:', message);
    
    // Handle redeem responses - FIXED: Extract item type
    if (message.includes('REDEEM_SUCCESS')) {
        // Extract item type from message
        let itemType = 'unknown';
        if (message.includes(':')) {
            itemType = message.split(':')[1].toLowerCase().trim();
        }
        console.log(`[Arduino] Redeem successful for: ${itemType}`);
        
        // Get cost from CONFIG
        let cost = 0;
        switch(itemType) {
            case 'pencil':
                cost = CONFIG.PENCIL_COST || 100;
                break;
            case 'eraser':
                cost = CONFIG.ERASER_COST || 150;
                break;
            case 'ballpen':
                cost = CONFIG.BALLPEN_COST || 100;
                break;
        }
        
        if (window.processRedeemSuccess) {
            window.processRedeemSuccess(itemType, cost);
        }
    }
    else if (message.includes('REDEEM_FAIL')) {
        console.log('[Arduino] Redeem failed');
        
        if (window.processRedeemFailed) {
            window.processRedeemFailed();
        }
    }

    // Handle deposit responses
    if (message.startsWith('VALID:')) {
        const item = message.replace('VALID:', '').trim().toLowerCase();
        console.log(`[Arduino] Valid ${item} detected`);
        
        if (window.processSuccessfulDeposit) {
            window.processSuccessfulDeposit(item);
        }
    }
    else if (message.startsWith('INVALID:')) {
        const item = message.replace('INVALID:', '').trim().toLowerCase();
        console.log(`[Arduino] Invalid ${item} detected`);
        
        if (window.processInvalidDeposit) {
            window.processInvalidDeposit(item);
        }
    }

}




// ==================== SESSION MANAGEMENT ====================

let sessionTimer;
let isWarningActive = false;

/**
 * Initialize auto-logout timers
 */
function initAutoLogout() {
    resetInactivityTimer();
    
    // Set up activity detection
    const events = ['mousedown', 'mousemove', 'keydown', 'touchstart', 'click', 'scroll'];
    events.forEach(event => {
        document.addEventListener(event, resetInactivityTimer, { passive: true });
    });
    
    // Set total session timer (2 hours)
    sessionTimer = setTimeout(() => {
        forceLogout('Session expired (2 hours)');
    }, CONFIG.sessionTimeout * 1000);
}

/**
 * Reset inactivity timer
 */
// Function to reset the timer
function resetInactivityTimer() {
    console.log('[Global] Resetting inactivity timer');
    
    // Clear existing timers
    clearTimeout(inactivityTimer);
    clearTimeout(warningTimer);
    
    // Reset inactivity timer
    inactivityTimer = setTimeout(() => {
        console.log('[Global] Inactivity timer expired, showing warning');
        showWarningTimer();
    }, (CONFIG.inactivityTimeout - CONFIG.warningTimeout) * 1000);
    
    // Reset warning timer
    warningTimer = setTimeout(() => {
        console.log('[Global] Warning timer expired, logging out');
        forceLogout('Auto-logout due to inactivity');
    }, CONFIG.inactivityTimeout * 1000);
}

/**
 * Show warning countdown
 */
function showWarningTimer() {
    let seconds = 30; // Fixed: Always 30 seconds
    
    if (document.getElementById('logoutWarningOverlay').classList.contains('show')) {
        return; // Already showing
    }
    
    // Show the warning overlay
    elements.logoutWarningOverlay.classList.add('show');
    
    // Update timer display
    function updateTimer() {
        const minutes = Math.floor(seconds / 60);
        const secs = seconds % 60;
        elements.logoutTimer.textContent = `${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
        
        if (seconds < 10) {
            elements.logoutTimer.style.color = '#ff3838';
        } else if (seconds < 20) {
            elements.logoutTimer.style.color = '#ff6b6b';
        }
        
        seconds--;
        
        if (seconds < 0) {
            clearInterval(logoutWarningInterval);
            elements.logoutWarningOverlay.classList.remove('show');
            forceLogout('Auto-logout due to inactivity');
        }
    }
    
    // Start countdown
    updateTimer();
    logoutWarningInterval = setInterval(updateTimer, 1000);
}



/**
 * Extend session
 */
function extendSession() {
    console.log('[Global] Extending session');
    
    // Reset all timers
    resetInactivityTimer();
    
    // Hide the logout warning overlay if it exists
    const logoutWarningOverlay = document.getElementById('logoutWarningOverlay');
    if (logoutWarningOverlay) {
        logoutWarningOverlay.classList.remove('show');
    }
    
    // Clear any dashboard-specific warning interval
    if (window.logoutWarningInterval) {
        clearInterval(window.logoutWarningInterval);
        window.logoutWarningInterval = null;
    }
}

/**
 * Force logout
 */
function forceLogout(reason = 'Session ended') {
    console.log(`[Logout] ${reason}`);
    
    // Clear all timers
    clearTimeout(inactivityTimer);
    clearTimeout(warningTimer);
    clearTimeout(sessionTimer);
    
    // Clear warning interval
    if (logoutWarningInterval) {
        clearInterval(logoutWarningInterval);
        logoutWarningInterval = null;
    }
    
    // Hide the logout warning overlay
    const logoutWarningOverlay = document.getElementById('logoutWarningOverlay');
    if (logoutWarningOverlay) {
        logoutWarningOverlay.classList.remove('show');
    }
    
    showLoading('Logging out...');
    
    // Clear session data
    localStorage.removeItem('sv_current_session');
    localStorage.removeItem('sv_current_user');
    removeStorage('current_session');
    
    setTimeout(() => {
        window.location.href = '/welcome';
    }, 1000);
}

// ==================== POINTS MANAGEMENT ====================

/**
 * Get current balance
 */
function getBalance() {
    const balance = parseFloat(getStorage('balance') || '0.00');
    return balance.toFixed(2);
}

/**
 * Update balance
 */
function updateBalance(points, action = 'add') {
    let currentBalance = parseFloat(getStorage('balance') || '0.00');
    
    if (action === 'add') {
        currentBalance += points;
    } else if (action === 'subtract') {
        currentBalance -= points;
    }
    
    setStorage('balance', currentBalance.toFixed(2));
    return currentBalance.toFixed(2);
}

/**
 * Check if user has enough points
 */
function hasEnoughPoints(required) {
    const currentBalance = parseFloat(getStorage('balance') || '0.00');
    return currentBalance >= required;
}

// ==================== SYSTEM STATUS ====================

let systemStatus = {
    paperMaintenance: false,
    plasticMaintenance: false,
    paperBinFull: false,
    plasticBinFull: false,
    pencilMaintenance: false, //testtesttest
    eraserMaintenance: false,
    ballpenMaintenance: false,
    pencilEmpty: false,
    eraserEmpty: false,
    ballpenEmpty: false,
    arduinoConnected: true,
    shredderActive: false
};

/**
 * Load system status
 */
function loadSystemStatus() {
    const stored = getStorage('system_status');
    if (stored) {
        try {
            systemStatus = JSON.parse(stored);
        } catch (e) {
            console.error('[System] Error parsing stored status:', e);
        }
    }
    return systemStatus;
}

/**
 * Save system status
 */
function saveSystemStatus() {
    setStorage('system_status', JSON.stringify(systemStatus));
}

/**
 * Check if any system issues exist
 */
function hasSystemIssues() {
    return Object.entries(systemStatus).some(([key, value]) => 
        key !== 'arduinoConnected' && key !== 'shredderActive' && value === true
    );
}

/**
 * Get maintenance list
 */
function getMaintenanceList() {
    const issues = [];
    
    if (systemStatus.paperMaintenance) issues.push('Paper deposit is under maintenance');
    if (systemStatus.plasticMaintenance) issues.push('Plastic deposit is under maintenance');
    if (systemStatus.paperBinFull) issues.push('Paper bin is full');
    if (systemStatus.plasticBinFull) issues.push('Plastic bin is full');
    return issues;
}

// ==================== KEYBOARD SHORTCUTS ====================

/**
 * Initialize keyboard shortcuts
 */


function handleEscape(e) {
    // Close any open overlays
    const overlays = document.querySelectorAll('.message-overlay, .maintenance-overlay');
    if (overlays.length > 0) {
        overlays.forEach(overlay => overlay.remove());
        return;
    }
    
    // Go back if on a page with back functionality
    if (window.location.pathname.includes('welcome')) {
        navigateTo('index');
    } else if (!window.location.pathname.includes('index')) {
        navigateTo('welcome');
    }
}


/**
 * Update balance on server
 */
function updateServerBalance(points, action, itemType) {
    const userData = JSON.parse(getStorage('sv_current_user') || '{}');
    const rfidUid = userData.rfid_uid || getStorage('sv_user_id');
    
    if (!rfidUid) {
        console.error('[Balance] No user ID found');
        return Promise.reject('No user ID');
    }
    
    return fetch('/api/user/update-balance', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            rfid_uid: rfidUid,
            points_change: points,
            action: action,
            item_type: itemType
        })
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            console.log(`[Balance] Server balance updated: ${action} ${points} points`);
            // Update local storage with server balance
            setStorage('balance', data.new_balance.toFixed(2));
            return data.new_balance;
        } else {
            throw new Error(data.error || 'Failed to update balance');
        }
    })
    .catch(error => {
        console.error('[Balance] Failed to update server balance:', error);
        throw error;
    });
}
   function loadUserData() {
    console.log('[Dashboard] Loading user data...');
    
    // Get user data from localStorage
    const userStr = localStorage.getItem('sv_current_user');
    
    if (!userStr) {
        console.error('[Dashboard] No user data found');
        window.location.href = '/id-login';
        return;
    }
    
    try {
        const user = JSON.parse(userStr);
        
        // Update UI with user data
        if (elements.userId) {
            elements.userId.textContent = user.rfid_uid || 'RFID-000000';
        }
        
        if (elements.userBalance) {
            const balance = user.balance || 0.0;
            elements.userBalance.textContent = `${balance.toFixed(2)} pts`;
        }
        
        if (elements.userExpiration) {
            if (user.expiration_date) {
                const expiry = new Date(user.expiration_date);
                const now = new Date();
                const diffTime = expiry - now;
                const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                
                const formattedDate = expiry.toLocaleDateString('en-US', {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric'
                });
                
                if (diffDays <= 0) {
                    elements.userExpiration.innerHTML = 
                        `${formattedDate} <span style="color:#ff6b6b">(Expired ${Math.abs(diffDays)}d ago)</span>`;
                    showExpiryWarning(diffDays);
                } else if (diffDays <= 14) {
                    elements.userExpiration.innerHTML = 
                        `${formattedDate} <span style="color:#ffb347">(${diffDays}d left)</span>`;
                    showExpiryWarning(diffDays);
                } else {
                    elements.userExpiration.textContent = formattedDate;
                    elements.expiryWarning.style.display = 'none';
                }
            } else {
                elements.userExpiration.textContent = 'Not set';
            }
        }
        
        console.log('[Dashboard] User data loaded:', user);
        
        // Update redeem options now that we have user data
        updateRedeemOptions();
        
    } catch (error) {
        console.error('[Dashboard] Error loading user data:', error);
        window.location.href = '/id-login';
    }
}

// Add to global.js
function updateUserBalance(points, operation, itemType) {
    return new Promise((resolve, reject) => {
        const user = JSON.parse(localStorage.getItem('sv_current_user'));
        if (!user || !user.rfid_uid) {
            console.error('[Balance] No user data available');
            reject('No user data');
            return;
        }
        
        fetch('/api/user/update_balance', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                rfid_uid: user.rfid_uid,
                points: points,
                operation: operation,
                item_type: itemType
            })
        })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                // Update local storage
                user.balance = data.new_balance;
                localStorage.setItem('sv_current_user', JSON.stringify(user));
                
                // Refresh user display
                if (window.loadUserData) {
                    window.loadUserData();
                }
                
                console.log('[Balance] Updated:', data.new_balance);
                resolve(data.new_balance);
            } else {
                console.error('[Balance] Update failed:', data.error);
                reject(data.error);
            }
        })
        .catch(error => {
            console.error('[Balance] API error:', error);
            reject(error);
        });
    });
}

function getUserInfo() {
    return new Promise((resolve, reject) => {
        const user = JSON.parse(localStorage.getItem('sv_current_user'));
        if (!user || !user.rfid_uid) {
            reject('No user data');
            return;
        }
        
        fetch(`/api/user/info?rfid_uid=${encodeURIComponent(user.rfid_uid)}`)
            .then(response => response.json())
            .then(data => {
                if (data.error) {
                    reject(data.error);
                } else {
                    // Update local storage with fresh data
                    localStorage.setItem('sv_current_user', JSON.stringify(data));
                    resolve(data);
                }
            })
            .catch(error => reject(error));
    });
}


  function initDashboard() {
    console.log('[Dashboard] Initializing...');
    
    // Check authentication
    if (!checkAuth()) {
        return;
    }
    
    // Load user data
    loadUserData();
    
    // Update system UI
    updateSystemUI();
    
    // Setup event listeners
    setupEventListeners();
    
    // Show maintenance notification if needed
    showMaintenanceNotification();
    
    // Start inactivity timer
    startInactivityTimer();
    
    // Update redeem options based on current balance
    updateRedeemOptions();
}



/**
 * Get balance from server
 */
function syncBalanceFromServer() {
    const userData = JSON.parse(getStorage('sv_current_user') || '{}');
    const rfidUid = userData.rfid_uid || getStorage('sv_user_id');
    
    if (!rfidUid) {
        console.warn('[Balance] No user ID for sync');
        return Promise.resolve();
    }
    
    return fetch(`/api/user/balance/${rfidUid}`)
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                const serverBalance = parseFloat(data.balance).toFixed(2);
                const currentBalance = parseFloat(getBalance() || '0.00').toFixed(2);
                
                // Update local storage with server balance
                setStorage('balance', serverBalance);
                console.log(`[Balance] Synced from server: ${serverBalance} (was ${currentBalance})`);
                return serverBalance;
            }
            return getBalance();
        })
        .catch(error => {
            console.warn('[Balance] Sync failed, using local:', error);
            return getBalance();
        });
}

/**
 * Update balance
 */
window.updateBalance = function(points, action = 'add', itemType = 'unknown') {
    const userData = JSON.parse(getStorage('sv_current_user') || '{}');
    const rfidUid = userData.rfid_uid || getStorage('sv_user_id');
    
    if (!rfidUid) {
        console.error('[Balance] No user ID found');
        return Promise.reject('No user ID');
    }
    
    // Update local storage immediately for UI responsiveness
    let currentBalance = parseFloat(getStorage('balance') || '0.00');
    
    if (action === 'add') {
        currentBalance += parseFloat(points);
    } else if (action === 'subtract') {
        currentBalance -= parseFloat(points);
        if (currentBalance < 0) currentBalance = 0;
    }
    
    const newBalance = currentBalance.toFixed(2);
    setStorage('balance', newBalance);
    
    // Send update to server
    return new Promise((resolve, reject) => {
        if (socket && socketConnected) {
            const message = `UPDATE_BALANCE:${rfidUid}:${action}:${points}:${itemType}`;
            console.log('[Balance] Sending to server:', message);
            socket.emit('message', message);
            resolve(newBalance);
        } else {
            console.warn('[Balance] Socket not connected, updating local storage only');
            resolve(newBalance);
        }
    });
};

// Update getBalance to optionally sync from server
window.getBalance = function(sync = false) {
    if (sync) {
        return syncBalanceFromServer()
            .then(balance => balance || '0.00');
    }
    const balance = parseFloat(getStorage('balance') || '0.00');
    return Promise.resolve(balance.toFixed(2));
};


// ==================== INITIALIZATION ====================

/**
 * Initialize the page
 */
function initPage() {
    console.log('[Global.js] Initializing page:', window.location.pathname);
    
    // Add loading overlay if not present
    createLoadingOverlay();
    
    // Initialize keyboard shortcuts
    initKeyboardShortcuts();
    
    // Initialize auto-logout for authenticated pages
    if (getStorage('current_session') || 
        window.location.pathname.includes('dashboard')) {
        initAutoLogout();
    }
    
    // Load system status if needed
    if (window.location.pathname.includes('dashboard')) {
        loadSystemStatus();
    }
    
    // Update copyright year if element exists
    const yearEl = document.getElementById('copyright-year');
    if (yearEl) {
        yearEl.textContent = new Date().getFullYear();
    }
    
    console.log(`[SmartVendo+] Page initialized: ${window.location.pathname}`);
}

// ==================== EXPOSE TO WINDOW ====================

// Make functions available globally
window.CONFIG = CONFIG;
window.initWebSocket = initWebSocket;
window.sendToArduino = sendToArduino;
window.onWebSocketMessage = onWebSocketMessage;
window.offWebSocketMessage = offWebSocketMessage;
window.showLoading = showLoading;
window.hideLoading = hideLoading;
window.showMessage = showMessage;
window.navigateTo = navigateTo;
window.getBalance = getBalance;
window.updateBalance = updateBalance;
window.hasEnoughPoints = hasEnoughPoints;
window.getStorage = getStorage;
window.setStorage = setStorage;
window.removeStorage = removeStorage;
window.clearAllStorage = clearAllStorage;
window.initAutoLogout = initAutoLogout;
window.resetInactivityTimer = resetInactivityTimer;
window.extendSession = extendSession;
window.forceLogout = forceLogout;
window.loadSystemStatus = loadSystemStatus;
window.saveSystemStatus = saveSystemStatus;
window.hasSystemIssues = hasSystemIssues;
window.getMaintenanceList = getMaintenanceList;
window.isConnected = isConnected;
window.removeWebSocketMessage = removeWebSocketMessage;
window.checkAuth = checkAuth;
window.updateConnectionStatus = updateConnectionStatus;

// Socket.IO connection status helper
window.isConnected = function() {
    return socketConnected;
};

document.addEventListener('DOMContentLoaded', function() {
    console.log('[Global.js] Page fully loaded');
    
    // Initialize WebSocket for pages that need it
    const currentPath = window.location.pathname;
    
    // Initialize WebSocket on pages that need real-time communication
    if (currentPath.includes('dashboard') || 
        currentPath.includes('id-login') ||
        currentPath.includes('signup-rfid')) {
        console.log('[Global.js] Initializing WebSocket for', currentPath);
        initWebSocket();
    }
    
    // Initialize dashboard if on dashboard page
    if (currentPath.includes('dashboard')) {
        initDashboard();
    }

    // Add F2 Admin Login Handler (Global)
    document.addEventListener('keydown', (e) => {
        if (e.key === 'F2') {
            e.preventDefault();
            console.log('[Admin] F2 pressed - logging in as admin');
            
            // Create admin user session
            const adminUser = {
                rfid_uid: 'ADMIN-001',
                student_id: 'ADMIN',
                email: 'admin@smartvendo.com',
                balance: 999999,
                expiration_date: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
                is_admin: true
            };
            
            localStorage.setItem('sv_current_user', JSON.stringify(adminUser));
            localStorage.setItem('sv_current_session', 'active');
            
            // Show loading and navigate
            if (currentPath.includes('dashboard')) {
                // Already on dashboard, just refresh
                location.reload();
            } else {
                // Navigate to dashboard
                window.location.href = '/dashboard';
            }
            return;
        }
    });
});

// Also initialize when page is fully loaded
window.addEventListener('load', function() {
    console.log('[Global.js] Page fully loaded');
    
    // Initialize WebSocket connection for pages that need it
    if (window.location.pathname.includes('dashboard') || 
        window.location.pathname.includes('id-login') ||
        window.location.pathname.includes('signup-rfid')) {
        
        console.log('[Socket.IO] Initializing Socket.IO connection...');
        setTimeout(() => {
            initWebSocket();
        }, 1000);
    }
});

// Update the existing updateBalance function in global.js:
window.updateBalance = function(points, action = 'add', itemType = 'unknown') {
    let currentBalance = parseFloat(getStorage('balance') || '0.00');
    
    if (action === 'add') {
        currentBalance += parseFloat(points);
    } else if (action === 'subtract') {
        currentBalance -= parseFloat(points);
        if (currentBalance < 0) currentBalance = 0;
    }
    
    // Update local storage immediately for UI responsiveness
    const newBalance = currentBalance.toFixed(2);
    setStorage('balance', newBalance);
    
    // Update server balance asynchronously
    updateServerBalance(points, action, itemType)
        .then(serverBalance => {
            console.log(`[Balance] Server confirmed: ${serverBalance}`);
        })
        .catch(error => {
            console.error('[Balance] Server update failed, using local:', error);
        });
    
    return newBalance;
};

// Update getBalance to optionally sync from server
window.getBalance = function(sync = false) {
    if (sync) {
        return syncBalanceFromServer()
            .then(balance => balance || '0.00');
    }
    const balance = parseFloat(getStorage('balance') || '0.00');
    return Promise.resolve(balance.toFixed(2));
};