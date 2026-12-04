<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useConfig } from "../config";
import pluginConfig from "../plugin.config";

const cfg = useConfig();

const showToken = ref(false);
const validationState = ref<'idle' | 'checking' | 'valid' | 'invalid' | 'error'>('idle');
const validationMessage = ref('');
let validationGeneration = 0;

const apiUrl = computed(() => cfg.url?.replace(/\/+$/, '') || 'https://api.listenbrainz.org');
const hasToken = computed(() => Boolean(cfg.apiKey?.trim()));
const canValidate = computed(() => hasToken.value && validationState.value !== 'checking');

const status = computed(() => {
  if (!cfg.enabled) return { label: 'Disabled', tone: 'muted' };
  if (!hasToken.value) return { label: 'Token needed', tone: 'warning' };
  return { label: 'Active', tone: 'active' };
});

const validationText = computed(() => {
  if (validationState.value === 'checking') return 'Checking token…';
  if (validationState.value === 'valid') return 'Token is valid';
  if (validationState.value === 'invalid') return 'Token was rejected';
  if (validationState.value === 'error') return validationMessage.value || 'Could not validate token';
  return '';
});

watch(() => [cfg.url, cfg.apiKey], () => {
  validationGeneration += 1;
  validationState.value = 'idle';
  validationMessage.value = '';
});

async function validateToken() {
  if (!canValidate.value) return;
  validationGeneration += 1;
  const generation = validationGeneration;
  validationState.value = 'checking';
  validationMessage.value = '';

  try {
    const response = await fetch(`${apiUrl.value}/1/validate-token`, {
      headers: {
        Authorization: `Token ${cfg.apiKey.trim()}`,
      },
    });
    const data = await response.json().catch(() => ({}));
    if (generation !== validationGeneration) return;
    validationState.value = response.ok && data.valid === true ? 'valid' : 'invalid';
    if (validationState.value === 'invalid') {
      validationMessage.value = data.error || data.message || 'Token was rejected';
    }
  } catch (error) {
    if (generation !== validationGeneration) return;
    validationState.value = 'error';
    validationMessage.value = error instanceof Error ? error.message : 'Could not reach ListenBrainz';
  }
}
</script>

<template>
  <div class="lb-settings">
    <header class="settings-hero">
      <div>
        <p class="eyebrow">Cider Plugin</p>
        <div class="title-row">
          <h1>ListenBrainz</h1>
          <span class="version">v{{ pluginConfig.version }}</span>
        </div>
        <p class="hero-copy">
          Send Apple Music playback from Cider to ListenBrainz with release, ISRC and MusicBrainz metadata.
        </p>
      </div>
      <span class="status-pill" :class="`status-pill--${status.tone}`">
        <span class="status-dot" aria-hidden="true"></span>
        {{ status.label }}
      </span>
    </header>

    <section class="settings-card" aria-labelledby="connection-heading">
      <div class="section-heading">
        <div>
          <h2 id="connection-heading">Connection</h2>
          <p>Use your ListenBrainz user token. Changes are saved automatically.</p>
        </div>
      </div>

      <div class="field-grid">
        <label class="field field--wide">
          <span class="field-label">User token</span>
          <span class="input-row">
            <input
              class="text-input"
              :type="showToken ? 'text' : 'password'"
              v-model="cfg.apiKey"
              placeholder="Paste your ListenBrainz token"
              autocomplete="off"
              spellcheck="false"
            />
            <button class="ghost-button" type="button" @click="showToken = !showToken">
              {{ showToken ? 'Hide' : 'Show' }}
            </button>
          </span>
          <span class="field-help">
            Copy the user token from
            <a href="https://listenbrainz.org/settings/" target="_blank" rel="noreferrer">ListenBrainz settings</a>.
          </span>
        </label>

        <div class="validation-row">
          <button class="primary-button" type="button" :disabled="!canValidate" @click="validateToken">
            {{ validationState === 'checking' ? 'Checking…' : 'Test connection' }}
          </button>
          <p v-if="validationText" class="validation-message" :class="`validation-message--${validationState}`" aria-live="polite">
            <span aria-hidden="true">{{ validationState === 'valid' ? '✓' : '!' }}</span>
            {{ validationText }}
          </p>
        </div>

        <details class="advanced-settings">
          <summary>Advanced endpoint</summary>
          <label class="field">
            <span class="field-label">API URL</span>
            <input
              class="text-input"
              type="url"
              v-model="cfg.url"
              placeholder="https://api.listenbrainz.org"
              spellcheck="false"
            />
            <span class="field-help">Only change this when using a compatible server or a local mock.</span>
          </label>
        </details>
      </div>
    </section>

    <section class="settings-card" aria-labelledby="scrobbling-heading">
      <div class="section-heading">
        <div>
          <h2 id="scrobbling-heading">Scrobbling</h2>
          <p>Control when playback is submitted and how the client appears on ListenBrainz.</p>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-copy">
          <h3>Submit listens</h3>
          <p>Send playing now updates and scrobbles after the playback threshold is reached.</p>
        </div>
        <label class="switch">
          <input type="checkbox" v-model="cfg.enabled" />
          <span class="switch-track" aria-hidden="true"></span>
          <span class="sr-only">Submit listens</span>
        </label>
      </div>

      <div class="client-choice" role="group" aria-labelledby="client-choice-heading">
        <h3 id="client-choice-heading">Client name</h3>
        <div class="choice-grid">
          <label class="choice-card" :class="{ 'choice-card--selected': cfg.useAppleMusicClientName }">
            <input type="radio" name="listenbrainz-client-name" :value="true" v-model="cfg.useAppleMusicClientName" />
            <span>
              <strong>Apple Music</strong>
              <small>Recommended. Matches the original music service.</small>
            </span>
          </label>
          <label class="choice-card" :class="{ 'choice-card--selected': !cfg.useAppleMusicClientName }">
            <input type="radio" name="listenbrainz-client-name" :value="false" v-model="cfg.useAppleMusicClientName" />
            <span>
              <strong>Cider</strong>
              <small>Use this when you want plays attributed to Cider itself.</small>
            </span>
          </label>
        </div>
      </div>

      <div class="notice" role="note">
        <strong>Duplicate warning:</strong>
        If Cider's built-in ListenBrainz integration is enabled too, the same track can be submitted twice.
        Keep only one integration active.
      </div>
    </section>

    <section class="settings-card" aria-labelledby="metadata-heading">
      <div class="section-heading">
        <div>
          <h2 id="metadata-heading">Metadata</h2>
          <p>MusicBrainz IDs improve matching and make ListenBrainz data more useful.</p>
        </div>
      </div>

      <div class="setting-row setting-row--start">
        <div class="setting-copy">
          <h3>MusicBrainz enrichment</h3>
          <p>
            Look up recording, artist, release and release group MBIDs. Results are cached locally for 30 days.
          </p>
          <div class="metadata-chips" aria-label="Included MusicBrainz identifiers">
            <span>recording</span>
            <span>artist</span>
            <span>release</span>
            <span>release group</span>
          </div>
        </div>
        <label class="switch">
          <input type="checkbox" v-model="cfg.mbidEnrichmentEnabled" />
          <span class="switch-track" aria-hidden="true"></span>
          <span class="sr-only">MusicBrainz enrichment</span>
        </label>
      </div>
    </section>
  </div>
</template>

<style scoped>
.lb-settings {
  width: min(760px, 100%);
  margin: 0 auto;
  padding: 24px 18px 36px;
  color: var(--systemPrimary, #f5f5f7);
  font-family: var(--fontFamily, inherit);
}

.settings-hero {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 20px;
}

.eyebrow {
  margin: 0 0 5px;
  color: color-mix(in srgb, currentColor 86%, transparent);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.title-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

h1,
h2,
h3,
p {
  margin: 0;
}

h1 {
  font-size: clamp(26px, 4vw, 34px);
  font-weight: 750;
  letter-spacing: -0.03em;
  line-height: 1.05;
}

h2 {
  font-size: 17px;
  font-weight: 720;
  letter-spacing: -0.01em;
}

h3 {
  font-size: 14px;
  font-weight: 680;
}

.version {
  padding: 3px 7px;
  border: 1px solid color-mix(in srgb, currentColor 15%, transparent);
  border-radius: 999px;
  color: color-mix(in srgb, currentColor 84%, transparent);
  font-size: 11px;
  font-weight: 650;
}

.hero-copy {
  max-width: 520px;
  margin-top: 8px;
  color: color-mix(in srgb, currentColor 86%, transparent);
  font-size: 14px;
  line-height: 1.5;
}

.status-pill {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 7px;
  padding: 7px 11px;
  border: 1px solid color-mix(in srgb, currentColor 13%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 6%, transparent);
  font-size: 12px;
  font-weight: 700;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
}

.status-pill--active {
  color: color-mix(in srgb, var(--q-positive, #34c759) 55%, currentColor);
}

.status-pill--warning {
  color: color-mix(in srgb, var(--q-warning, #ff9f0a) 55%, currentColor);
}

.status-pill--muted {
  color: color-mix(in srgb, var(--systemPrimary, #f5f5f7) 66%, transparent);
}

.settings-card {
  margin-top: 14px;
  padding: 20px;
  border: 1px solid color-mix(in srgb, currentColor 11%, transparent);
  border-radius: 18px;
  background: color-mix(in srgb, currentColor 5%, transparent);
  box-shadow: 0 12px 32px color-mix(in srgb, #000 18%, transparent);
}

.section-heading {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
}

.section-heading p,
.setting-copy p,
.field-help {
  color: color-mix(in srgb, currentColor 86%, transparent);
  font-size: 13px;
  line-height: 1.45;
}

.section-heading p {
  margin-top: 5px;
}

.field-grid {
  display: grid;
  gap: 16px;
}

.field {
  display: grid;
  gap: 8px;
}

.field-label {
  font-size: 13px;
  font-weight: 700;
}

.input-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
}

.text-input {
  width: 100%;
  min-height: 42px;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
  border-radius: 11px;
  outline: none;
  background: color-mix(in srgb, currentColor 5%, transparent);
  color: inherit;
  font: inherit;
  transition: border-color 150ms ease, box-shadow 150ms ease, background 150ms ease;
}

.text-input::placeholder {
  color: color-mix(in srgb, currentColor 38%, transparent);
}

.text-input:focus-visible {
  border-color: var(--q-primary, #fa2d48);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--q-primary, #fa2d48) 24%, transparent);
  background: color-mix(in srgb, currentColor 7%, transparent);
}

.field-help a {
  color: var(--q-primary, #fa2d48);
  font-weight: 650;
  text-decoration: none;
}

.field-help a:hover {
  text-decoration: underline;
}

.validation-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

button {
  font: inherit;
}

.primary-button,
.ghost-button {
  min-height: 38px;
  border-radius: 11px;
  cursor: pointer;
  font-weight: 700;
  transition: transform 120ms ease, opacity 120ms ease, background 120ms ease;
}

.primary-button {
  padding: 0 15px;
  border: 0;
  background: var(--q-primary, #fa2d48);
  color: #fff;
}

.ghost-button {
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  background: color-mix(in srgb, currentColor 5%, transparent);
  color: inherit;
}

.primary-button:hover:not(:disabled),
.ghost-button:hover:not(:disabled) {
  transform: translateY(-1px);
}

.primary-button:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.primary-button:focus-visible,
.ghost-button:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--q-primary, #fa2d48);
  outline-offset: 3px;
}

.validation-message {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 650;
}

.validation-message--valid {
  color: color-mix(in srgb, var(--q-positive, #34c759) 55%, currentColor);
}

.validation-message--invalid,
.validation-message--error {
  color: color-mix(in srgb, var(--q-negative, #ff453a) 55%, currentColor);
}

.validation-message--checking {
  color: color-mix(in srgb, currentColor 84%, transparent);
}

.advanced-settings {
  border-top: 1px solid color-mix(in srgb, currentColor 9%, transparent);
  padding-top: 12px;
}

.advanced-settings summary {
  width: fit-content;
  cursor: pointer;
  color: color-mix(in srgb, currentColor 86%, transparent);
  font-size: 13px;
  font-weight: 700;
}

.advanced-settings[open] summary {
  margin-bottom: 12px;
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 4px 0 16px;
}

.setting-row--start {
  align-items: flex-start;
  padding-bottom: 0;
}

.setting-copy {
  min-width: 0;
}

.setting-copy p {
  margin-top: 4px;
}

.switch {
  position: relative;
  flex: 0 0 auto;
  width: 48px;
  height: 29px;
  cursor: pointer;
}

.switch input {
  position: absolute;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

.switch-track {
  position: absolute;
  inset: 0;
  border: 1px solid color-mix(in srgb, currentColor 13%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 16%, transparent);
  transition: background 150ms ease, border-color 150ms ease;
}

.switch-track::after {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 21px;
  height: 21px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 2px 8px rgb(0 0 0 / 0.3);
  content: '';
  transition: transform 150ms ease;
}

.switch input:checked + .switch-track {
  border-color: color-mix(in srgb, var(--q-positive, #34c759) 55%, currentColor);
  background: var(--q-positive, #34c759);
}

.switch input:checked + .switch-track::after {
  transform: translateX(19px);
}

.switch input:focus-visible + .switch-track {
  outline: 2px solid var(--q-primary, #fa2d48);
  outline-offset: 3px;
}

.client-choice {
  margin: 0;
  padding: 14px 0 16px;
  border-top: 1px solid color-mix(in srgb, currentColor 9%, transparent);
}

.client-choice > h3 {
  margin-bottom: 10px;
  font-size: 13px;
  font-weight: 750;
}

.choice-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.choice-card {
  display: flex;
  gap: 10px;
  min-width: 0;
  padding: 12px;
  border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  border-radius: 13px;
  background: color-mix(in srgb, currentColor 4%, transparent);
  cursor: pointer;
  transition: border-color 150ms ease, background 150ms ease;
}

.choice-card input {
  margin-top: 3px;
  accent-color: var(--q-primary, #fa2d48);
}

.choice-card strong,
.choice-card small {
  display: block;
}

.choice-card strong {
  font-size: 13px;
}

.choice-card small {
  margin-top: 3px;
  color: color-mix(in srgb, currentColor 84%, transparent);
  font-size: 12px;
  line-height: 1.35;
}

.choice-card--selected {
  border-color: color-mix(in srgb, var(--q-primary, #fa2d48) 70%, transparent);
  background: color-mix(in srgb, var(--q-primary, #fa2d48) 10%, transparent);
}

.choice-card:focus-within {
  outline: 2px solid var(--q-primary, #fa2d48);
  outline-offset: 3px;
}

.notice {
  padding: 12px 13px;
  border: 1px solid color-mix(in srgb, var(--q-warning, #ff9f0a) 28%, transparent);
  border-radius: 13px;
  background: color-mix(in srgb, var(--q-warning, #ff9f0a) 10%, transparent);
  color: color-mix(in srgb, currentColor 88%, transparent);
  font-size: 13px;
  line-height: 1.45;
}

.notice strong {
  color: color-mix(in srgb, var(--q-warning, #ff9f0a) 55%, currentColor);
}


/* Quasar exposes the active scheme on body. Fixed pairs are needed because no single
   semantic hue can keep 4.5:1 contrast on both light and dark surfaces. */
body.body--light .lb-settings .validation-message--valid,
body.body--light .lb-settings .status-pill--active {
  color: #0d3216;
}

body.body--light .lb-settings .validation-message--invalid,
body.body--light .lb-settings .validation-message--error {
  color: #40110e;
}

body.body--light .lb-settings .status-pill--warning,
body.body--light .lb-settings .notice strong {
  color: #402802;
}

body.body--dark .lb-settings .validation-message--valid,
body.body--dark .lb-settings .status-pill--active {
  color: #ccf1d6;
}

body.body--dark .lb-settings .validation-message--invalid,
body.body--dark .lb-settings .validation-message--error {
  color: #ffd0ce;
}

body.body--dark .lb-settings .status-pill--warning,
body.body--dark .lb-settings .notice strong {
  color: #ffe7c2;
}

.metadata-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.metadata-chips span {
  padding: 4px 8px;
  border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 5%, transparent);
  color: color-mix(in srgb, currentColor 86%, transparent);
  font-size: 11px;
  font-weight: 700;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 620px) {
  .lb-settings {
    padding: 18px 12px 28px;
  }

  .settings-hero,
  .setting-row {
    align-items: flex-start;
  }

  .settings-hero {
    flex-direction: column;
    gap: 12px;
  }

  .settings-card {
    padding: 16px;
    border-radius: 15px;
  }

  .choice-grid {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    transition-duration: 0.01ms !important;
  }
}
</style>
