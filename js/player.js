/**
 * PlayerService - handles HLS and direct stream playback
 */
class PlayerService {
    constructor(videoElement) {
        this.video = videoElement;
        this.hls = null;
        this.currentChannel = null;
    }

    async play(channel, streamUrl) {
        this.currentChannel = channel;
        this.stop();

        if (!streamUrl) {
            throw new Error('URL de flux manquante');
        }

        console.log('Playing:', streamUrl);

        // Try HLS.js for m3u8 streams
        if (streamUrl.includes('.m3u8') || streamUrl.includes('m3u8')) {
            return this._playHLS(streamUrl);
        }

        // Try native playback
        return this._playNative(streamUrl);
    }

    _playHLS(url) {
        return new Promise((resolve, reject) => {
            if (typeof Hls !== 'undefined' && Hls.isSupported()) {
                this.hls = new Hls({
                    enableWorker: true,
                    lowLatencyMode: true,
                    backBufferLength: 90
                });
                this.hls.loadSource(url);
                this.hls.attachMedia(this.video);
                this.hls.on(Hls.Events.MANIFEST_PARSED, () => {
                    this.video.play().then(resolve).catch(reject);
                });
                this.hls.on(Hls.Events.ERROR, (event, data) => {
                    if (data.fatal) {
                        reject(new Error(`HLS erreur: ${data.type}`));
                    }
                });
            } else if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
                // Native HLS (Safari/iOS)
                this._playNative(url).then(resolve).catch(reject);
            } else {
                reject(new Error('HLS non supporté sur ce navigateur'));
            }
        });
    }

    _playNative(url) {
        return new Promise((resolve, reject) => {
            this.video.src = url;
            this.video.load();
            this.video.play()
                .then(resolve)
                .catch(err => reject(new Error(`Lecture impossible: ${err.message}`)));
        });
    }

    stop() {
        if (this.hls) {
            this.hls.destroy();
            this.hls = null;
        }
        this.video.pause();
        this.video.src = '';
        this.video.load();
    }

    toggleFullscreen() {
        if (!document.fullscreenElement) {
            (this.video.requestFullscreen || this.video.webkitRequestFullscreen).call(this.video);
        } else {
            document.exitFullscreen();
        }
    }
}
