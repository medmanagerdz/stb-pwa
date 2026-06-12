/**
 * PortalService - STB IPTV Portal Client
 * Uses multiple CORS proxy strategies with automatic fallback
 */
class PortalService {
    constructor() {
        this.config = null;
        this.token = null;
        this.categories = new Map();
        this.channels = [];

        // Ordered list of CORS proxy strategies
        this.proxyStrategies = [
            {
                name: 'corsproxy.io',
                build: (url) => `https://corsproxy.io/?${encodeURIComponent(url)}`,
                passHeaders: true
            },
            {
                name: 'allorigins',
                build: (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
                passHeaders: false
            },
            {
                name: 'cors.sh',
                build: (url) => url,
                extraHeaders: { 'x-cors-api-key': 'temp_' + Math.random().toString(36).slice(2) },
                passHeaders: true
            }
        ];

        this.activeProxy = null;
        this.onStatusUpdate = null; // callback(message)
    }

    // ─── Config helpers ────────────────────────────────────────────────────────

    normalizeBase(url) {
        let base = url.trim();
        if (!base.startsWith('http')) base = 'http://' + base;
        base = base.replace(/\/c\/?$/, '').replace(/\/$/, '');
        return base;
    }

    saveConfig() {
        if (this.config) localStorage.setItem('stb_config', JSON.stringify(this.config));
    }

    loadConfig() {
        try {
            const saved = localStorage.getItem('stb_config');
            if (saved) { this.config = JSON.parse(saved); return this.config; }
        } catch (_) {}
        return null;
    }

    clearConfig() {
        localStorage.removeItem('stb_config');
        this.config = null;
        this.token = null;
        this.categories.clear();
        this.channels = [];
    }

    // ─── Proxy fetch with fallback ─────────────────────────────────────────────

    async fetchViaProxy(targetUrl, extraHeaders = {}) {
        // If we already found a working proxy, use it directly
        if (this.activeProxy !== null) {
            return this._fetchWithStrategy(this.proxyStrategies[this.activeProxy], targetUrl, extraHeaders);
        }

        // Try each proxy in order
        for (let i = 0; i < this.proxyStrategies.length; i++) {
            const strategy = this.proxyStrategies[i];
            this._status(`Essai proxy: ${strategy.name}…`);
            try {
                const result = await this._fetchWithStrategy(strategy, targetUrl, extraHeaders);
                this.activeProxy = i;
                this._status(`Proxy actif: ${strategy.name}`);
                return result;
            } catch (err) {
                console.warn(`Proxy ${strategy.name} failed:`, err.message);
            }
        }

        // Last resort: direct fetch (works if server has CORS headers)
        this._status('Tentative connexion directe…');
        return fetch(targetUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...extraHeaders }
        });
    }

    async _fetchWithStrategy(strategy, targetUrl, extraHeaders = {}) {
        const proxiedUrl = strategy.build(targetUrl);
        const headers = { 'Content-Type': 'application/json' };

        if (strategy.passHeaders) {
            Object.assign(headers, extraHeaders);
        }
        if (strategy.extraHeaders) {
            Object.assign(headers, strategy.extraHeaders);
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);

        try {
            const response = await fetch(proxiedUrl, {
                method: 'POST',
                headers,
                signal: controller.signal
            });

            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return response;
        } finally {
            clearTimeout(timeout);
        }
    }

    _status(msg) {
        console.log('[PortalService]', msg);
        if (this.onStatusUpdate) this.onStatusUpdate(msg);
    }

    // ─── STB Protocol ─────────────────────────────────────────────────────────

    async connect(portalURL, macAddress) {
        this.config = { portalURL, macAddress };
        this.activeProxy = null; // reset proxy on new connection

        try {
            this._status('Handshake en cours…');
            const handshake = await this.performHandshake();
            this.token = handshake.token;

            if (!this.token) throw new Error('Aucun token reçu — vérifiez votre adresse MAC');

            this._status('Chargement des chaînes…');
            const channels = await this.getAllChannels();
            this.processChannels(channels);

            return { success: true, categories: this.categories, channels: this.channels };
        } catch (error) {
            console.error('Connexion échouée:', error);
            return { success: false, error: error.message };
        }
    }

    async performHandshake() {
        const base = this.normalizeBase(this.config.portalURL);
        const url = `${base}/stb/handshake`;

        const response = await this.fetchViaProxy(url, {
            'X-MAC': this.config.macAddress
        });

        const data = await response.json();
        console.log('Handshake response:', data);

        if (!data || (data.error && !data.token)) {
            throw new Error(data.error || 'Réponse handshake invalide');
        }

        return data;
    }

    async getAllChannels() {
        const base = this.normalizeBase(this.config.portalURL);
        const url = `${base}/stb/get_all_channels`;

        const response = await this.fetchViaProxy(url, {
            'X-MAC': this.config.macAddress,
            'X-Token': this.token
        });

        const data = await response.json();
        return Array.isArray(data) ? data : (data.channels || data.data || []);
    }

    processChannels(channelsData) {
        this.categories.clear();
        this.channels = channelsData;

        if (!Array.isArray(channelsData) || channelsData.length === 0) {
            throw new Error('Aucune chaîne reçue du portail');
        }

        channelsData.forEach(ch => {
            const catId = ch.category_id || ch.cat_id || 'other';
            const catName = ch.category_name || ch.cat_name || 'Autres';

            if (!this.categories.has(catId)) {
                this.categories.set(catId, { id: catId, name: catName, channels: [] });
            }

            this.categories.get(catId).channels.push({
                id: ch.id || ch.cmd,
                name: ch.name || ch.title || 'Chaîne inconnue',
                number: String(ch.num || ch.number || ''),
                streamUrl: ch.stream_url || ch.url || ch.cmd || '',
                logo: ch.logo || ch.icon || '',
                categoryId: catId
            });
        });

        console.log(`✅ ${this.channels.length} chaînes dans ${this.categories.size} catégories`);
    }

    // Build stream URL (some portals need token injection)
    getStreamUrl(channel) {
        let url = channel.streamUrl;
        if (!url) return '';

        // Some portals use cmd:// scheme needing resolution
        if (url.startsWith('cmd://')) {
            const base = this.normalizeBase(this.config.portalURL);
            const cmd = encodeURIComponent(url);
            return `${base}/stb/get_stream?cmd=${cmd}&token=${this.token}`;
        }

        return url;
    }
}
