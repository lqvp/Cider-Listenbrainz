import { defineCustomElement } from "./utils/CustomElement/apiCustomElement.ts";
import { PluginAPI } from "@ciderapp/pluginkit";
import settings from "./components/settings.vue";
import { customElementName } from "./utils";
import config from './plugin.config.ts'
import { createApp, h } from 'vue'
import { createPinia } from "pinia";
import { lookupMBIDs, MBIDLookupResult } from "./lib/musicbrainz.ts";

import { useConfig } from "./config.ts";

/**
 * Initializing a Vue app instance so we can use things like Pinia.
 */
const pinia = createPinia()
const pluginApp = createApp(h('div'));
pluginApp.use(pinia)

/**
 * Custom Elements that will be registered in the app
 */
export const CustomElements
    = {
    'settings': defineCustomElement(settings, {
        shadowRoot: false,
        appContext: pluginApp,
    }),
}

type MediaItem = {
    id?: string;
    type?: string;
    url?: string | { appleMusic?: string };
    attributes?: Record<string, any>;
};

type ActiveTrack = {
    key: string;
    item: MediaItem;
    listenedAt: number;
    elapsedSeconds: number;
    lastTickAt: number;
    lastPositionSeconds: number | null;
    wasPlaying: boolean;
    scrobbled: boolean;
    mbidsPromise: Promise<MBIDLookupResult | null> | null;
};

let setupAlreadyRan = false;
let activeTrack: ActiveTrack | null = null;

function appleMusicStore(): any {
    try {
        return (globalThis as any).__PLUGINSYS__?.Stores?.appleMusicStore;
    } catch (error) {
        console.debug('[ListenBrainz] Apple Music store unavailable', error);
        return null;
    }
}

function nowPlayingItem(): MediaItem | null {
    return (appleMusicStore()?.nowPlayingItem ?? null) as MediaItem | null;
}

function isPlaybackPlaying(): boolean {
    return appleMusicStore()?.isPlaying !== false;
}

function playbackPositionSeconds(): number | null {
    const position = appleMusicStore()?.audioElement?.currentTime;
    return Number.isFinite(position) ? Number(position) : null;
}

function playbackEnded(): boolean {
    return appleMusicStore()?.audioElement?.ended === true;
}

function attrsOf(item: MediaItem): Record<string, any> {
    return item.attributes ?? {};
}

function numericId(value: unknown): string | null {
    const text = String(value ?? '');
    return /^\d+$/.test(text) ? text : null;
}

function trackKey(item: MediaItem): string | null {
    const attrs = attrsOf(item);
    const id = attrs.playParams?.catalogId ?? attrs.playParams?.id ?? item.id;
    if (id) return String(id);
    if (!attrs.name || !attrs.artistName) return null;
    return `text:${attrs.artistName}|${attrs.name}|${attrs.albumName ?? ''}`;
}

function constructSongUrl(item: MediaItem): string | null {
    const attrs = attrsOf(item);
    if (typeof attrs.url === 'string' && attrs.url.startsWith('http')) return attrs.url;
    if (typeof item.url === 'string' && item.url.startsWith('http')) return item.url;
    if (typeof item.url === 'object' && item.url?.appleMusic) return item.url.appleMusic;

    const playParams = attrs.playParams;
    const catalogId = numericId(playParams?.catalogId);
    if (catalogId) return `https://music.apple.com/jp/song/${catalogId}`;

    if (playParams?.id && playParams.kind === 'song') {
        const songId = numericId(String(playParams.id).split('/').pop());
        if (songId) return `https://music.apple.com/jp/song/${songId}`;
    }

    const itemId = numericId(item.id);
    if (itemId) return `https://music.apple.com/jp/song/${itemId}`;
    if (attrs.isrc) return `https://music.apple.com/search?isrc=${encodeURIComponent(attrs.isrc)}`;
    if (attrs.name && attrs.artistName) {
        const query = encodeURIComponent(`${attrs.name} ${attrs.artistName}`);
        return `https://music.apple.com/search?term=${query}`;
    }
    return null;
}

function buildTrackMetadata(item: MediaItem, clientName: string, mbids?: MBIDLookupResult | null) {
    const attrs = attrsOf(item);
    const additional_info: Record<string, any> = {
        media_player: clientName,
        submission_client: clientName,
        submission_client_version: config.version,
        music_service: 'music.apple.com',
    };

    if (attrs.durationInMillis) additional_info.duration_ms = attrs.durationInMillis;
    const originUrl = constructSongUrl(item);
    if (originUrl) additional_info.origin_url = originUrl;
    if (attrs.trackNumber) additional_info.tracknumber = String(attrs.trackNumber);
    if (attrs.isrc) additional_info.isrc = attrs.isrc;
    if (Array.isArray(attrs.genreNames) && attrs.genreNames.length) additional_info.tags = attrs.genreNames;

    if (mbids?.recording_mbid) additional_info.recording_mbid = mbids.recording_mbid;
    if (mbids?.artist_mbids?.length) additional_info.artist_mbids = mbids.artist_mbids;
    if (mbids?.release_mbid) additional_info.release_mbid = mbids.release_mbid;
    if (mbids?.release_group_mbid) additional_info.release_group_mbid = mbids.release_group_mbid;

    const track_metadata: Record<string, any> = {
        additional_info,
        artist_name: attrs.artistName || 'Unknown Artist',
        track_name: attrs.name || 'Unknown Track',
    };
    if (attrs.albumName) track_metadata.release_name = attrs.albumName;
    return track_metadata;
}

function listenBrainzUrl(path: string): string {
    const baseUrl = (useConfig().url.trim() || 'https://api.listenbrainz.org').replace(/\/+$/, '');
    return `${baseUrl}${path}`;
}

async function submitListens(body: Record<string, any>): Promise<void> {
    const cfg = useConfig();
    const apiKey = cfg.apiKey.trim();
    if (!cfg.enabled || !apiKey) return;
    const response = await fetch(listenBrainzUrl('/1/submit-listens'), {
        method: 'POST',
        body: JSON.stringify(body),
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Token ${apiKey}`,
        },
    });
    if (!response.ok) {
        console.debug('[ListenBrainz] submit-listens failed', response.status, await response.text().catch(() => ''));
    }
}

function lookupForItem(item: MediaItem): Promise<MBIDLookupResult | null> | null {
    const cfg = useConfig();
    if (!cfg.mbidEnrichmentEnabled) return null;
    const attrs = attrsOf(item);
    if (!attrs.artistName || !attrs.name) return null;
    return lookupMBIDs(attrs.artistName, attrs.name, attrs.albumName, attrs.isrc).catch(error => {
        console.debug('[ListenBrainz] MBID lookup failed', error);
        return null;
    });
}

function timeout<T>(ms: number): Promise<T | null> {
    return new Promise(resolve => setTimeout(() => resolve(null), ms));
}

async function waitForMBIDs(track: ActiveTrack, ms: number): Promise<MBIDLookupResult | null> {
    if (!track.mbidsPromise) return null;
    return Promise.race([track.mbidsPromise, timeout<MBIDLookupResult>(ms)]);
}

function clientName(): string {
    return useConfig().useAppleMusicClientName ? 'Apple Music' : 'Cider';
}

async function submitNowPlaying(track: ActiveTrack): Promise<void> {
    const post = (mbids: MBIDLookupResult | null) => submitListens({
        listen_type: 'playing_now',
        payload: [
            {
                track_metadata: buildTrackMetadata(track.item, clientName(), mbids),
            },
        ],
    }).catch(error => console.debug('[ListenBrainz] playing_now submit failed', error));

    const initialMbids = await waitForMBIDs(track, 1500);
    if (activeTrack !== track) return;
    await post(initialMbids);

    if (!initialMbids && track.mbidsPromise) {
        const mbids = await track.mbidsPromise;
        if (activeTrack === track && mbids?.recording_mbid) await post(mbids);
    }
}

function shouldScrobble(track: ActiveTrack): boolean {
    const attrs = attrsOf(track.item);
    const elapsedSeconds = track.elapsedSeconds;
    const durationSeconds = Number(attrs.durationInMillis ?? 0) / 1000;
    if (durationSeconds > 0 && durationSeconds < 30) return false;
    const threshold = durationSeconds > 0 ? Math.min(durationSeconds * 0.5, 240) : 240;
    return elapsedSeconds >= Math.max(30, threshold);
}

async function scrobbleTrack(track: ActiveTrack): Promise<void> {
    if (track.scrobbled || !shouldScrobble(track)) return;
    track.scrobbled = true;
    const mbids = await waitForMBIDs(track, 8000);
    await submitListens({
        listen_type: 'single',
        payload: [
            {
                listened_at: track.listenedAt,
                track_metadata: buildTrackMetadata(track.item, clientName(), mbids),
            },
        ],
    }).catch(error => {
        track.scrobbled = false;
        console.debug('[ListenBrainz] scrobble submit failed', error);
    });
}

function updateElapsed(track: ActiveTrack, now = Date.now()): void {
    const position = playbackPositionSeconds();
    const playing = isPlaybackPlaying();
    if (playing) {
        const attrs = attrsOf(track.item);
        const durationSeconds = Number(attrs.durationInMillis ?? 0) / 1000;
        track.elapsedSeconds += Math.max(0, (now - track.lastTickAt) / 1000);
        if (durationSeconds > 0) track.elapsedSeconds = Math.min(track.elapsedSeconds, durationSeconds);
    }
    track.lastTickAt = now;
    track.wasPlaying = playing;
    if (position !== null) track.lastPositionSeconds = position;
}

function finalizeElapsed(track: ActiveTrack, nextPositionSeconds: number | null): void {
    const now = Date.now();
    const wallDelta = Math.max(0, (now - track.lastTickAt) / 1000);
    const attrs = attrsOf(track.item);
    const durationSeconds = Number(attrs.durationInMillis ?? 0) / 1000;
    let credit = 0;

    if (!track.wasPlaying) {
        credit = 0;
    } else if (nextPositionSeconds !== null) {
        credit = Math.max(0, wallDelta - nextPositionSeconds);
    } else if (playbackEnded() && durationSeconds > 0 && track.lastPositionSeconds !== null) {
        credit = Math.max(0, durationSeconds - track.lastPositionSeconds);
    }

    track.elapsedSeconds += Math.min(credit, wallDelta);
    if (durationSeconds > 0) track.elapsedSeconds = Math.min(track.elapsedSeconds, durationSeconds);
    track.lastTickAt = now;
}

function startTrack(item: MediaItem, key: string): void {
    const position = playbackPositionSeconds();
    const track: ActiveTrack = {
        key,
        item,
        listenedAt: Math.floor(Date.now() / 1000),
        elapsedSeconds: position !== null && position <= 3 ? position : 0,
        lastTickAt: Date.now(),
        lastPositionSeconds: position,
        wasPlaying: isPlaybackPlaying(),
        scrobbled: false,
        mbidsPromise: lookupForItem(item),
    };
    activeTrack = track;
    void submitNowPlaying(track);
}

function pollPlayback(): void {
    if (!useConfig().enabled) {
        activeTrack = null;
        return;
    }
    const item = nowPlayingItem();
    const key = item ? trackKey(item) : null;

    if (!item || !key) {
        const ended = activeTrack;
        activeTrack = null;
        if (ended) {
            finalizeElapsed(ended, null);
            void scrobbleTrack(ended);
        }
        return;
    }

    if (activeTrack?.key === key) {
        updateElapsed(activeTrack);
        return;
    }

    const previous = activeTrack;
    const nextPosition = playbackPositionSeconds();
    startTrack(item, key);
    if (previous) {
        finalizeElapsed(previous, nextPosition);
        void scrobbleTrack(previous);
    }
}

export default {
    name: 'ListenBrainz',
    identifier: config.identifier,
    ce_prefix: config.ce_prefix,
    description: config.description,
    version: config.version,
    author: config.author,
    repo: config.repo,
    pluginKitVersion: '4.0.0',
    /**
     * Defining our custom settings panel element
     */
    SettingsElement: customElementName('settings'),
    /**
     * Initial setup function that is executed when the plugin is loaded
     */
    setup() {
        if (setupAlreadyRan) return;
        setupAlreadyRan = true;

        // Temp workaround
        // @ts-ignore
        window.__VUE_OPTIONS_API__ = true
        for (const [key, value] of Object.entries(CustomElements)) {
            const _key = key as keyof typeof CustomElements;
            customElements.define(customElementName(_key), value)
        }

        window.setInterval(pollPlayback, 2000);
        pollPlayback();
    },
} as PluginAPI
