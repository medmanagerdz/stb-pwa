/**
 * PortalService - STB IPTV Portal Client
 * Proxies HTTPS publics + fallback proxy local
 */
class PortalService {
    constructor() {
        this.config = null;
        this.token = null;
        this.categories = new Map();
        this.channels = [];

        // Proxies HTTPS — tous contactent le portail HTTP depuis un serveur tiers
        // pour contourner le blocage mixed-content du navigateur
        this.proxyStrategies = [
            {
                name: 'corsproxy.io',
                build: (url) => `https://corsproxy.io/?${encodeURIComponent(url)}`,
                passHeaders: true,
                method: 'POST'
            },
            {
                name: 'thingproxy',
                build: (url) => `https://thingproxy.freeboard.io/fetch/${url}`,
                passHeaders: true,
                method: 'POST'
            },
            {
                name: 'allorigins-post',
                build: (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
                passHeaders: false,
                method: 'POST'
            },
            {
                name: 'jsonp.afeld',
                build: (url) => `https://cors-anywhere.herokuapp.com/${url}`,
                passHeaders: true,
                method: 'POST'
            },
            {
                name: 'localhost',
                build: (url) => `http://localhost:3000/?url=${encodeURIComponent(url)}`,
                passHeaders: true,
                method: 'POST',
                localOnly: true
            }
        ];

        this.activeProxy = null;
        this.onStatusUpdate = null;
    }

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

    async fetchViaProxy(targetUrl, extraHeaders = {}) {
        if (this.activeProxy !== null) {
            return this._fetchWithStrategy(this.proxyStrategies[this.activeProxy], targetUrl, extraHeaders);
        }

        for (let i = 0; i < this.proxyStrategies.length; i++) {
            const strategy = this.proxyStrategies[i];
            // Skip localhost proxy quand on est sur HTTPS distant
            if (strategy.localOnly && location.protocol === 'https:' && !location.hostname.includes('localhost')) {
                // On essaie quand même localhost en dernier recours
            }
            this._status(`Essai proxy ${i+1}/${this.proxyStrategies.length}: ${strategy.name}…`);
            try {
                const result = await this._fetchWithStrategy(strategy, targetUrl, extraHeaders);
                this.activeProxy = i;
                this._status(`✅ Proxy actif: ${strategy.name}`);
                return result;
            } catch (err) {
                console.warn(`Proxy ${strategy.name} failed:`, err.message);
            }
        }

        throw new Error('Tous les proxies ont échoué. Lancez node cors-proxy.js sur votre PC et ouvrez http://localhost:5000');
    }

    async _fetchWithStrategy(strategy, targetUrl, extraHeaders = {}) {
        const proxiedUrl = strategy.build(targetUrl);
        const headers = { 'Content-Type': 'application/json' };

        if (strategy.passHeaders) {
            Object.assign(headers, extraHeaders);
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);

        try {
            const response = await fetch(proxiedUrl, {
                method: strategy.method || 'POST',
                headers,
                signal: controller.signal
            });

            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            // Vérifie que la réponse est du JSON valide
            const text = await response.text();
            if (!text || text.trim() === '') throw new Error('Réponse vide');

            // Tente le parse JSON
            let data;
            try {
                data = JSON.parse(text);
            } catch {
                throw new Error('Réponse non-JSON');
            }

            // Retourne un faux Response avec les données parsées
            return {
                ok: true,
                json: async () => data,
                _data: data
            };
        } finally {
            clearTimeout(timeout);
        }
    }

    _status(msg) {
        console.log('[PortalService]', msg);
        if (this.onStatusUpdate) this.onStatusUpdate(msg);
    }

    async connect(portalURL, macAddress) {
        this.config = { portalURL, macAddress };
        this.activeProxy = null;

        try {
            this._status('Handshake en cours…');
            const handshake = await this.performHandshake();
            this.token = handshake.token;

            if (!this.token) throw new Error('Aucun token reçu — MAC invalide ou abonnement expiré');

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

    getStreamUrl(channel) {
        let url = channel.streamUrl;
        if (!url) return '';

        if (url.startsWith('cmd://')) {
            const base = this.normalizeBase(this.config.portalURL);
            const cmd = encodeURIComponent(url);
            return `${base}/stb/get_stream?cmd=${cmd}&token=${this.token}`;
        }

        return url;
    }
}
