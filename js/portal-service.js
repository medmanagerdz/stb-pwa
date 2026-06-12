/**
 * PortalService - STB IPTV Portal Client
 * Utilise le proxy personnel sur Render
 */
class PortalService {
    constructor() {
        this.config = null;
        this.token = null;
        this.categories = new Map();
        this.channels = [];

        // Proxy personnel HTTPS → contacte les portails HTTP sans blocage
        this.proxyUrl = 'https://stb-proxy-9pn4.onrender.com/?url=';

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
        const proxied = this.proxyUrl + encodeURIComponent(targetUrl);

        this._status(`Connexion via proxy…`);
        console.log('Fetching:', proxied);

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 20000);

        try {
            const response = await fetch(proxied, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...extraHeaders
                },
                signal: controller.signal
            });

            if (!response.ok) throw new Error(`Proxy HTTP ${response.status}`);

            const text = await response.text();
            if (!text || text.trim() === '') throw new Error('Réponse vide du portail');

            let data;
            try {
                data = JSON.parse(text);
            } catch {
                console.error('Réponse non-JSON:', text.substring(0, 200));
                throw new Error('Réponse invalide du portail');
            }

            return { ok: true, json: async () => data };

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
