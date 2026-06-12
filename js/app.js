/**
 * STB Player - Main App Controller
 */

const portalService = new PortalService();
let playerService = null;
let allChannels = [];
let currentCategory = null;

// ─── Screen management ────────────────────────────────────────────────────────

const $ = (id) => document.getElementById(id);

function showScreen(name) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    const screen = $(`${name}-screen`);
    if (screen) screen.classList.add('active');
}

function setLoading(show, message = 'Connexion…') {
    const overlay = $('loading-overlay');
    const msg = $('loading-message');
    if (!overlay) return;
    if (show) {
        if (msg) msg.textContent = message;
        overlay.classList.remove('hidden');
    } else {
        overlay.classList.add('hidden');
    }
}

function showError(message, duration = 6000) {
    const el = $('error-message');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('hidden');
    if (duration > 0) setTimeout(() => el.classList.add('hidden'), duration);
}

function hideError() {
    const el = $('error-message');
    if (el) el.classList.add('hidden');
}

// ─── Channel display ──────────────────────────────────────────────────────────

function displayChannels(channels) {
    const grid = $('channels-grid');
    if (!grid) return;
    grid.innerHTML = '';

    if (!channels.length) {
        grid.innerHTML = `<div class="empty-state">
            <span class="empty-icon">📭</span>
            <p>Aucune chaîne trouvée</p>
        </div>`;
        return;
    }

    const frag = document.createDocumentFragment();
    channels.forEach(ch => {
        const card = document.createElement('div');
        card.className = 'channel-card';
        card.setAttribute('role', 'button');
        card.setAttribute('tabindex', '0');
        card.setAttribute('aria-label', `Lire ${ch.name}`);

        const logoHtml = ch.logo
            ? `<img class="ch-logo" src="${ch.logo}" alt="" loading="lazy" onerror="this.style.display='none'">`
            : `<div class="ch-logo-placeholder">📺</div>`;

        card.innerHTML = `
            ${logoHtml}
            <div class="ch-info">
                <span class="ch-name">${escapeHtml(ch.name)}</span>
                ${ch.number ? `<span class="ch-num">#${ch.number}</span>` : ''}
            </div>
            <span class="ch-play-icon">▶</span>
        `;

        const play = () => openPlayer(ch);
        card.addEventListener('click', play);
        card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') play(); });
        frag.appendChild(card);
    });

    grid.appendChild(frag);
}

function loadCategories() {
    const tabsContainer = $('categories-tabs');
    const categories = Array.from(portalService.categories.values());
    allChannels = [];

    if (tabsContainer) tabsContainer.innerHTML = '';

    // "All" tab
    const allTab = createCategoryTab(`Tout (${portalService.channels.length})`, () => {
        setActiveTab(allTab);
        displayChannels(allChannels);
    }, true);
    if (tabsContainer) tabsContainer.appendChild(allTab);

    categories.forEach(cat => {
        const tab = createCategoryTab(`${cat.name} (${cat.channels.length})`, () => {
            setActiveTab(tab);
            displayChannels(cat.channels);
        });
        if (tabsContainer) tabsContainer.appendChild(tab);
        allChannels.push(...cat.channels);
    });

    // Show all channels initially
    displayChannels(allChannels);

    // Search
    const search = $('search-channels');
    if (search) {
        search.value = '';
        search.addEventListener('input', e => {
            const term = e.target.value.toLowerCase().trim();
            if (!term) {
                displayChannels(allChannels);
                return;
            }
            const filtered = allChannels.filter(ch =>
                ch.name.toLowerCase().includes(term) ||
                ch.number.includes(term)
            );
            displayChannels(filtered);
        });
    }
}

function createCategoryTab(label, onClick, active = false) {
    const btn = document.createElement('button');
    btn.className = 'cat-tab' + (active ? ' active' : '');
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
}

function setActiveTab(tab) {
    document.querySelectorAll('.cat-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
}

// ─── Player ───────────────────────────────────────────────────────────────────

function openPlayer(channel) {
    const video = $('video-player');
    if (!playerService) playerService = new PlayerService(video);

    const streamUrl = portalService.getStreamUrl(channel);
    $('player-channel-name').textContent = channel.name;
    $('player-channel-num').textContent = channel.number ? `#${channel.number}` : '';

    showScreen('player');

    playerService.play(channel, streamUrl).catch(err => {
        showPlayerError(err.message);
    });
}

function closePlayer() {
    if (playerService) playerService.stop();
    showScreen('channels');
}

function showPlayerError(msg) {
    const el = $('player-error');
    if (el) {
        el.textContent = msg;
        el.classList.remove('hidden');
    }
}

// ─── Connection ───────────────────────────────────────────────────────────────

async function handleConnect() {
    const portalURL = $('portal-url').value.trim();
    const macAddress = $('mac-address').value.trim().toUpperCase();

    hideError();

    if (!portalURL) { showError('Entrez l\'URL du portail'); return; }
    if (!macAddress) { showError('Entrez votre adresse MAC'); return; }

    if (!/^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(macAddress)) {
        showError('Format MAC invalide — utilisez XX:XX:XX:XX:XX:XX');
        return;
    }

    setLoading(true, 'Connexion au portail…');

    portalService.onStatusUpdate = (msg) => {
        setLoading(true, msg);
    };

    const result = await portalService.connect(portalURL, macAddress);
    setLoading(false);

    if (result.success) {
        portalService.saveConfig();
        loadCategories();
        showScreen('channels');
        const statusEl = $('connection-status');
        if (statusEl) {
            statusEl.textContent = `✅ ${portalService.channels.length} chaînes`;
        }
    } else {
        showError(`❌ ${result.error}`);
    }
}

function escapeHtml(str) {
    const d = document.createElement('div');
    d.textContent = str;
    return d.innerHTML;
}

// ─── Init ─────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
    // Connect button
    const connectBtn = $('connect-btn');
    if (connectBtn) connectBtn.addEventListener('click', handleConnect);

    // Enter key on inputs
    [$('portal-url'), $('mac-address')].forEach(input => {
        if (input) input.addEventListener('keydown', e => {
            if (e.key === 'Enter') handleConnect();
        });
    });

    // Back from channels
    const backBtn = $('back-config');
    if (backBtn) backBtn.addEventListener('click', () => showScreen('config'));

    // Close player
    const closeBtn = $('close-player');
    if (closeBtn) closeBtn.addEventListener('click', closePlayer);

    // Fullscreen button
    const fsBtn = $('fullscreen-btn');
    if (fsBtn) fsBtn.addEventListener('click', () => {
        if (playerService) playerService.toggleFullscreen();
    });

    // MAC address auto-format
    const macInput = $('mac-address');
    if (macInput) {
        macInput.addEventListener('input', e => {
            let val = e.target.value.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
            val = val.match(/.{1,2}/g)?.join(':') || val;
            if (val.length <= 17) e.target.value = val;
        });
    }

    // Restore saved config
    const saved = portalService.loadConfig();
    if (saved) {
        if ($('portal-url')) $('portal-url').value = saved.portalURL;
        if ($('mac-address')) $('mac-address').value = saved.macAddress;
    }

    // Register service worker
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./service-worker.js').catch(console.warn);
    }
});
