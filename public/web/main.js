// Blip website controller. Talks to our own /api backend (Vercel API routes, or any API base
// configured through window.BLIP_API_BASE) and reuses the Blip view builders for the UI.

import { icon, logoMark } from './icons.js';
import { escapeHtml, formatCountdown, parseFrom, truncate } from './util.js';
import { renderHero, renderInbox, renderLegal, renderWelcome } from './view-inbox.js';
import { renderDetail, renderSettings } from './view-detail.js';

const API_BASE = String(window.BLIP_API_BASE || '').replace(/\/+$/, '');
const POLL_MS = 5000;
const LS = {
  uid: 'blip.uid',
  settings: 'blip.settings',
  permanentEmail: 'blip.permanentEmail',
  filter: 'blip.filter'
};

const $ = (id) => document.getElementById(id);

const state = {
  uid: loadUid(),
  mode: 'temp',
  temp: null,
  tempError: '',
  permanent: null,
  permanentError: '',
  payment: null,
  savedPermanents: [],
  selectedId: null,
  filter: 'all',
  settings: { autoRefresh: true, notify: true, autoCopy: false },
  settingsOpen: false,
  modeLoading: false,
  modeLoadingFor: null,
  busy: {},
  polling: false,
  detailLoading: false,
  detailError: '',
  detailToken: 0,
  booted: false,
  compact: window.innerWidth <= 980
};

function loadUid() {
  let value = '';
  try {
    value = localStorage.getItem(LS.uid) || '';
  } catch {
    // Storage may be blocked; fall back to an in-memory id.
  }
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(value)) {
    value = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `u_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    try {
      localStorage.setItem(LS.uid, value);
    } catch {
      // Ignore storage failures.
    }
  }
  return value;
}

function loadLocalSettings() {
  try {
    const raw = localStorage.getItem(LS.settings);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      state.settings = {
        autoRefresh: parsed.autoRefresh !== false,
        notify: parsed.notify !== false,
        autoCopy: parsed.autoCopy === true
      };
    }
  } catch {
    // Defaults are fine.
  }
}

function persistSettings() {
  try {
    localStorage.setItem(LS.settings, JSON.stringify(state.settings));
  } catch {
    // Ignore storage failures.
  }
}

function loadFilterPreference() {
  try {
    const saved = localStorage.getItem(LS.filter);
    if (saved === 'codes' || saved === 'all') state.filter = saved;
  } catch {
    // Default is fine.
  }
}

function rememberPermanent(email) {
  try {
    if (email) {
      localStorage.setItem(LS.permanentEmail, email);
      state.lastPermanentEmail = email;
    } else {
      localStorage.removeItem(LS.permanentEmail);
      state.lastPermanentEmail = '';
    }
  } catch {
    // Ignore storage failures.
  }
}

function lastPermanentEmail() {
  try {
    return localStorage.getItem(LS.permanentEmail) || '';
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

function syncUid(uid) {
  if (uid && /^[A-Za-z0-9_-]{8,64}$/.test(uid) && uid !== state.uid) {
    state.uid = uid;
    try {
      localStorage.setItem(LS.uid, uid);
    } catch {
      // Ignore storage failures.
    }
  }
}

async function api(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        'X-Blip-User': state.uid,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store'
    });
  } catch {
    const error = new Error('Could not reach the Blip API. Check your connection and try again.');
    error.code = 'network';
    throw error;
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok || (data && data.error)) {
    const error = new Error(data?.error?.message || `Request failed (${response.status}). Please try again.`);
    error.code = data?.error?.code || 'error';
    error.status = response.status;
    throw error;
  }
  if (data?.uid) syncUid(data.uid);
  return data || {};
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function setBusy(key, value) {
  if (value === false || value == null || value === '') delete state.busy[key];
  else state.busy[key] = value;
}

function currentInbox() {
  return state.mode === 'temp' ? state.temp : state.permanent;
}

function setInbox(kind, inbox) {
  if (kind === 'temp') {
    state.temp = inbox || null;
    if (inbox) state.tempError = '';
  } else {
    state.permanent = inbox || null;
    if (inbox) state.permanentError = '';
  }
}

function selectedMessage() {
  const active = currentInbox();
  if (!active || !state.selectedId) return null;
  return (active.messages || []).find((m) => m.id === state.selectedId) || null;
}

function buildView() {
  const now = Date.now();
  const active = currentInbox();
  const messages = active?.messages || [];
  let sync = {
    status: 'ok',
    initialized: Boolean(active?.initialized),
    lastSync: active?.lastSync || 0,
    error: active?.error || null,
    expiresAt: active?.expiresAt || null
  };
  if (active) {
    const expired = active.kind === 'temp' && (active.expired || (active.expiresAt && now >= Number(active.expiresAt)));
    if (expired) sync.status = 'expired';
    else if (active.error) sync.status = 'error';
  }
  return {
    snapshot: {
      active,
      activeId: active?.id || null,
      messages,
      sync,
      settings: state.settings,
      now,
      sessions: []
    },
    filter: state.filter,
    busy: state.busy,
    payment: state.payment,
    selectedId: state.selectedId,
    detailLoading: state.detailLoading,
    detailError: state.detailError,
    tempError: state.tempError
  };
}

function toast(message, tone = 'ok', duration = 3000) {
  if (!message) return;
  const root = $('toastRoot');
  if (!root) return;
  while (root.children.length >= 3) root.firstElementChild.remove();
  const node = document.createElement('div');
  node.className = `toast${tone === 'error' ? ' is-error' : tone === 'info' ? ' is-info' : ''}`;
  node.innerHTML = `${icon(tone === 'error' ? 'alert' : tone === 'info' ? 'info' : 'check', 15)}<span>${escapeHtml(message)}</span>`;
  root.appendChild(node);
  setTimeout(() => {
    node.classList.add('is-leaving');
    setTimeout(() => node.remove(), 240);
  }, duration);
}

async function copyText(text) {
  const value = String(text ?? '');
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function flashCopied(button) {
  if (!button) return;
  button.classList.add('is-copied');
  clearTimeout(button._blipCopiedTimer);
  button._blipCopiedTimer = setTimeout(() => {
    try {
      button.classList.remove('is-copied');
    } catch {
      // Re-rendered in the meantime.
    }
  }, 1600);
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

function renderPermanentPlaceholder(mode) {
  if (mode === 'temp') {
    return `<div class="detail-empty">
      <h2>Your inbox, in focus</h2>
      <p>Pick a message on the left to read it here. When a verification email arrives, Blip lifts the code out so you can copy it in one click.</p>
      <div class="tip-row">
        <span class="tip-chip">${icon('key', 13)} Codes found automatically</span>
        <span class="tip-chip">${icon('shield', 13)} Remote images blocked</span>
        <span class="tip-chip">${icon('clock', 13)} Temp messages auto-delete after 24h</span>
      </div>
    </div>`;
  }
  return `<div class="detail-empty">
    <h2>Permanent inbox, searchable anytime</h2>
    <p>Generate a permanent email on the left, or type an existing permanent address into the search bar above. Its inbox opens right here and its messages are kept until deleted.</p>
    <div class="tip-row">
      <span class="tip-chip">${icon('lock', 13)} Private non-Gmail inbox</span>
      <span class="tip-chip">${icon('search', 13)} Reopen by email address</span>
      <span class="tip-chip">${icon('archive', 13)} Messages never auto-delete</span>
    </div>
  </div>`;
}

function render() {
  if (!state.booted) return;
  const app = $('app');
  const heroRoot = $('heroRoot');
  const inboxRoot = $('inboxRoot');
  const detailRoot = $('detailRoot');
  const legalRoot = $('legalRoot');
  const overlayRoot = $('overlayRoot');
  if (!app || !heroRoot || !inboxRoot || !detailRoot || !legalRoot || !overlayRoot) return;

  const view = buildView();
  const active = view.snapshot.active;

  document.querySelectorAll('.nav-tab').forEach((tab) => {
    const on = tab.dataset.mode === state.mode;
    tab.classList.toggle('is-active', on);
    tab.classList.toggle('is-loading', on && state.modeLoading);
    tab.setAttribute('aria-current', on ? 'page' : 'false');
    tab.setAttribute('aria-busy', String(Boolean(on && state.modeLoading)));
  });

  if (active) {
    heroRoot.innerHTML = renderHero(view);
    inboxRoot.innerHTML = renderInbox(view);
    legalRoot.innerHTML = renderLegal(active);
    const hasSelection = Boolean(state.selectedId && (active.messages || []).some((m) => m.id === state.selectedId));
    detailRoot.innerHTML = state.mode === 'permanent' && !hasSelection
      ? renderPermanentPlaceholder('permanent')
      : renderDetail(view, { isPopup: false });
  } else {
    heroRoot.innerHTML = renderWelcome({ ...view, tempError: state.tempError, permanentError: state.permanentError }, state.mode);
    inboxRoot.innerHTML = '';
    legalRoot.innerHTML = renderLegal(null);
    detailRoot.innerHTML = renderPermanentPlaceholder(state.mode);
  }

  overlayRoot.innerHTML = renderSettings(state);

  const reading = Boolean(active && selectedMessage());
  app.className = `shell-full mode-full${state.mode === 'permanent' ? ' mode-permanent' : ''}`;
  app.classList.toggle('is-reading', reading && state.compact);

  const refreshBtn = $('refreshBtn');
  if (refreshBtn) {
    refreshBtn.classList.toggle('is-busy', Boolean(state.busy.refresh));
    refreshBtn.disabled = Boolean(state.busy.refresh);
    refreshBtn.setAttribute('aria-busy', String(Boolean(state.busy.refresh)));
  }
}

// ---------------------------------------------------------------------------
// Generation / inbox open / polling
// ---------------------------------------------------------------------------

async function generateTemp() {
  if (state.busy.hero) return;
  setBusy('hero', 'temp');
  render();
  try {
    const data = await api('/api/temp/generate', { method: 'POST' });
    setInbox('temp', data.inbox);
    state.tempError = '';
    if (state.mode !== 'temp') state.mode = 'temp';
    state.selectedId = null;
    state.detailError = '';
    state.detailLoading = false;
    state.detailToken += 1;
    toast('Fresh Gmail address ready', 'ok');
  } catch (error) {
    if (state.mode === 'temp' && !state.temp) state.tempError = error.message || 'Could not generate a Gmail address right now.';
    toast(error.message || 'Could not generate a Gmail address right now.', 'error', 4200);
  } finally {
    setBusy('hero', false);
    render();
  }
}

async function generatePermanent() {
  if (state.busy.hero) return;
  setBusy('hero', 'permanent');
  render();
  try {
    const data = await api('/api/permanent/generate', { method: 'POST' });
    setInbox('permanent', data.inbox);
    state.payment = data.payment || null;
    state.permanentError = '';
    if (Array.isArray(data.savedPermanents)) state.savedPermanents = data.savedPermanents;
    state.mode = 'permanent';
    state.selectedId = null;
    state.detailError = '';
    state.detailLoading = false;
    state.detailToken += 1;
    rememberPermanent(data.inbox.email);
    toast('Permanent email ready', 'ok');
  } catch (error) {
    if (state.mode === 'permanent' && !state.permanent) state.permanentError = error.message || 'Could not generate a permanent email right now.';
    toast(error.message || 'Could not generate a permanent email right now.', 'error', 4200);
  } finally {
    setBusy('hero', false);
    render();
  }
}

async function openPermanent(email, { fromTabSwitch = false } = {}) {
  const target = String(email || '').trim().toLowerCase();
  if (!target) {
    if (!fromTabSwitch) toast('Enter a permanent email address to search.', 'error', 3000);
    return false;
  }
  const data = await api(`/api/permanent?email=${encodeURIComponent(target)}`);
  setInbox('permanent', data.inbox);
  state.permanentError = '';
  if (!fromTabSwitch) state.mode = 'permanent';
  state.selectedId = null;
  state.detailError = '';
  state.detailLoading = false;
  state.detailToken += 1;
  state.settingsOpen = false;
  rememberPermanent(data.inbox.email);
  return true;
}

function newMessagesSince(inbox, beforeMap) {
  return (inbox?.messages || []).filter((m) => !beforeMap.has(m.id));
}

function announceFresh(inbox, beforeMap) {
  const fresh = newMessagesSince(inbox, beforeMap);
  if (!fresh.length) return fresh;
  const withOtp = fresh.find((m) => m.otp);
  const latest = withOtp || fresh[0];
  const sender = parseFrom(latest.from).name;
  if (state.settings.autoCopy && latest.otp) {
    copyText(latest.otp).then((ok) => {
      if (ok) toast(`Code ${latest.otp} copied`, 'info', 2400);
    });
  }
  if (state.settings.notify && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      const title = latest.otp ? `New code: ${latest.otp}` : `New email from ${truncate(sender, 26)}`;
      const body = latest.otp ? `${truncate(sender, 28)} · ${truncate(latest.subject, 64)}` : truncate(latest.subject, 80);
      new Notification(title, { body, icon: '/icons/icon128.png' });
    } catch {
      // Notifications are best-effort.
    }
  }
  return fresh;
}

async function pollCurrent() {
  const active = currentInbox();
  if (!active || state.polling) return null;
  if (active.kind === 'temp' && (active.expired || (active.expiresAt && Date.now() >= Number(active.expiresAt)))) return null;
  state.polling = true;
  try {
    const before = new Map((active.messages || []).map((m) => [m.id, m]));
    const data = state.mode === 'temp'
      ? await api('/api/temp/poll', { method: 'POST' })
      : await api('/api/permanent/poll', { method: 'POST', body: { email: active.email } });
    if (state.mode === 'temp') state.temp = data.inbox;
    else state.permanent = data.inbox;
    announceFresh(data.inbox, before);
    return { inbox: data.inbox, before };
  } finally {
    state.polling = false;
  }
}

async function silentPoll() {
  if (!state.booted || document.hidden || state.polling || state.busy.refresh || state.detailLoading) return;
  if (state.settings.autoRefresh === false) return;
  if (!currentInbox()) return;
  try {
    const result = await pollCurrent();
    if (result) render();
  } catch {
    // Background failures wait for the next tick.
  }
}

async function refreshManual() {
  if (state.busy.refresh) return;
  if (!currentInbox()) {
    if (state.mode === 'temp') await generateTemp();
    else await generatePermanent();
    return;
  }
  setBusy('refresh', true);
  render();
  try {
    const result = await pollCurrent();
    setBusy('refresh', false);
    if (result) {
      const fresh = newMessagesSince(result.inbox, result.before);
      if (result.inbox.error) toast(result.inbox.error.message || 'Could not refresh this inbox. Please try again.', 'error', 3800);
      else toast(fresh.length ? `${fresh.length} new message${fresh.length === 1 ? '' : 's'}` : 'Inbox is up to date', 'info', 2200);
    }
  } catch (error) {
    setBusy('refresh', false);
    toast(error.message || 'Could not refresh this inbox.', 'error', 3800);
  }
  render();
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

async function loadTempDetail(messageId, token) {
  try {
    const data = await api('/api/temp/message', { method: 'POST', body: { messageId } });
    if (token !== state.detailToken) return;
    state.detailLoading = false;
    state.detailError = '';
    if (state.temp) state.temp = data.inbox;
    render();
  } catch (error) {
    if (token !== state.detailToken) return;
    state.detailLoading = false;
    state.detailError = error.message || 'Could not load this message right now.';
    render();
  }
}

function openMessage(id) {
  const active = currentInbox();
  if (!active) return;
  const message = (active.messages || []).find((m) => m.id === id);
  if (!message) return;

  state.selectedId = id;
  state.detailError = '';

  if (!message.read) {
    message.read = true;
    const call = state.mode === 'temp'
      ? api('/api/temp/read', { method: 'POST', body: { messageId: id } })
      : api('/api/permanent/read', { method: 'POST', body: { email: active.email, messageId: id } });
    const activeId = active.id;
    call.then((data) => {
      if (state.mode === 'temp' && state.temp?.id === activeId) state.temp = data.inbox;
      else if (state.mode === 'permanent' && state.permanent?.id === activeId) state.permanent = data.inbox;
    }).catch(() => {});
  }

  const needsDetail = state.mode === 'temp' && !message.detailLoaded;
  state.detailLoading = needsDetail;
  state.detailToken += 1;
  render();
  if (state.compact) window.scrollTo(0, 0);
  if (needsDetail) loadTempDetail(id, state.detailToken);
}

function retryDetail(id) {
  if (!state.selectedId && id) state.selectedId = id;
  if (!state.selectedId || state.detailLoading) return;
  state.detailError = '';
  state.detailLoading = true;
  state.detailToken += 1;
  render();
  loadTempDetail(state.selectedId, state.detailToken);
}

function closeDetail() {
  if (!state.selectedId) return;
  state.selectedId = null;
  state.detailError = '';
  state.detailLoading = false;
  state.detailToken += 1;
  render();
  if (state.compact) window.scrollTo(0, 0);
}

// ---------------------------------------------------------------------------
// Settings / mode
// ---------------------------------------------------------------------------

function openSettings() {
  state.settingsOpen = true;
  render();
  setTimeout(() => {
    const close = document.querySelector('#settingsOverlay [data-action="close-settings"]');
    if (close) close.focus();
  }, 0);
}

function closeSettings() {
  if (!state.settingsOpen) return;
  state.settingsOpen = false;
  render();
  const btn = $('settingsBtn');
  if (btn) btn.focus();
}

async function toggleSetting(key) {
  if (!['autoRefresh', 'notify', 'autoCopy'].includes(key)) return;
  const busyKey = `setting:${key}`;
  if (state.busy[busyKey]) return;
  const next = !state.settings[key];
  setBusy(busyKey, true);
  try {
    if (key === 'notify' && next && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // Permission prompt may be unavailable; the toggle still controls in-page behaviour.
      }
    }
    state.settings = { ...state.settings, [key]: next };
    persistSettings();
  } finally {
    setBusy(busyKey, false);
    render();
  }
}

function setMode(mode, { fromSettings = false } = {}) {
  if (mode !== 'temp' && mode !== 'permanent') return;
  if (fromSettings) state.settingsOpen = false;

  // Switch immediately to the cached inbox for this mode — no waiting on the network.
  const cached = currentInbox();
  state.mode = mode;
  state.selectedId = null;
  state.detailError = '';
  state.detailLoading = false;
  state.detailToken += 1;
  state.modeLoading = !cached;
  render();

  // Load the target inbox in the background when it is not cached yet.
  if (!cached) loadInboxForMode(mode);
}

async function loadInboxForMode(mode) {
  if (state.modeLoadingFor === mode) return;
  state.modeLoadingFor = mode;
  try {
    if (mode === 'permanent' && !state.permanent) {
      const remembered = lastPermanentEmail();
      if (remembered) {
        try {
          await openPermanent(remembered, { fromTabSwitch: true });
        } catch {
          // The remembered address may be gone; keep the welcome screen.
        }
      }
    } else if (mode === 'temp' && !state.temp) {
      try {
        const data = await api('/api/temp');
        if (data?.inbox) {
          state.temp = data.inbox;
          state.tempError = '';
        }
      } catch {
        // Bootstrap already reported the failure; the welcome screen shows it.
      }
    }
  } finally {
    state.modeLoading = false;
    state.modeLoadingFor = null;
    if (state.mode === mode) render();
  }
}

function setFilter(filter) {
  const next = filter === 'codes' ? 'codes' : 'all';
  if (next === state.filter) return;
  state.filter = next;
  try {
    localStorage.setItem(LS.filter, next);
  } catch {
    // Ignore storage failures.
  }
  render();
}

function tickClock() {
  if (!state.booted) return;
  const active = currentInbox();
  if (!active) return;
  const expiresAt = Number(active.expiresAt) || 0;
  const remaining = expiresAt ? expiresAt - Date.now() : 0;
  document.querySelectorAll('[data-countdown]').forEach((node) => {
    node.textContent = formatCountdown(remaining);
  });
  if (active.kind === 'temp' && expiresAt && remaining <= 0 && !state.polling && !active.expired) {
    silentPoll();
  }
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

async function copyAddress(button) {
  const active = currentInbox();
  const email = active?.email;
  if (!email) return;
  const ok = await copyText(email);
  if (!ok) {
    toast("Couldn't reach the clipboard. Select the address and copy it manually.", 'error');
    return;
  }
  flashCopied(button);
  toast('Email address copied', 'info');
}

async function copyCode(button, code) {
  if (!code) return;
  const ok = await copyText(code);
  if (!ok) {
    toast("Couldn't reach the clipboard. Select the code and copy it manually.", 'error');
    return;
  }
  flashCopied(button);
  toast(`Code ${code} copied`, 'info');
}

async function handleSearchSubmit(event) {
  event.preventDefault();
  if (state.busy.search) return;
  const input = $('permSearchInput');
  const button = $('permSearchBtn');
  const email = String(input?.value || '').trim().toLowerCase();
  if (!email) {
    toast('Enter a permanent email address to search.', 'error', 3000);
    if (input) input.focus();
    return;
  }
  setBusy('search', true);
  if (button) {
    button.disabled = true;
    button.innerHTML = '<span class="spinner"></span> Opening…';
  }
  try {
    const ok = await openPermanent(email);
    if (ok) {
      if (input) input.value = '';
      toast('Permanent inbox opened', 'info');
    }
  } catch (error) {
    toast(error.message || 'No permanent inbox was found for that email address.', 'error', 4200);
  } finally {
    setBusy('search', false);
    if (button) {
      button.disabled = false;
      button.textContent = 'Open inbox';
    }
    render();
  }
}

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (target.id === 'settingsOverlay') {
    closeSettings();
    return;
  }
  const trigger = target.closest('[data-action]');
  if (!trigger || trigger.disabled) return;
  const action = trigger.dataset.action;
  switch (action) {
    case 'set-mode':
      setMode(trigger.dataset.mode, { fromSettings: Boolean(trigger.closest('#settingsOverlay')) });
      break;
    case 'generate-temp':
      generateTemp();
      break;
    case 'generate-permanent':
      generatePermanent();
      break;
    case 'open-permanent':
      openPermanent(trigger.dataset.email || '')
        .then(() => {
          toast('Permanent inbox opened', 'info');
          render();
        })
        .catch((error) => toast(error.message || 'Could not open that permanent inbox.', 'error', 4200));
      break;
    case 'copy-address':
      copyAddress(trigger);
      break;
    case 'copy-otp':
      copyCode(trigger, trigger.dataset.code || '');
      break;
    case 'copy-upi':
      copyText(trigger.dataset.vpa || '').then((ok) => {
        if (ok) toast('UPI ID copied', 'info', 2200);
        else toast("Couldn't reach the clipboard. Copy the UPI ID manually.", 'error');
      });
      break;
    case 'set-filter':
      setFilter(trigger.dataset.filter);
      break;
    case 'open-message':
      openMessage(trigger.dataset.id);
      break;
    case 'back':
      closeDetail();
      break;
    case 'retry-detail':
      retryDetail(trigger.dataset.id);
      break;
    case 'refresh':
      refreshManual();
      break;
    case 'open-settings':
      openSettings();
      break;
    case 'close-settings':
      closeSettings();
      break;
    case 'toggle-setting':
      toggleSetting(trigger.dataset.key);
      break;
    default:
      break;
  }
});

document.addEventListener('submit', (event) => {
  if (event.target?.id === 'permSearchForm') handleSearchSubmit(event);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (state.settingsOpen) {
      closeSettings();
      return;
    }
    if (state.selectedId) closeDetail();
    return;
  }
  if (event.key === 'Enter' || event.key === ' ') {
    const target = event.target;
    if (target instanceof Element && target.matches('.msg[data-action="open-message"]') && target === event.target) {
      event.preventDefault();
      openMessage(target.dataset.id);
    }
  }
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

function setupChrome() {
  const brandLogo = $('brandLogo');
  if (brandLogo) brandLogo.innerHTML = logoMark(38);
  const splashMark = $('splashMark');
  if (splashMark) splashMark.innerHTML = logoMark(46);
  const fatalIcon = $('fatalIcon');
  if (fatalIcon) fatalIcon.innerHTML = icon('wifiOff', 26);
  const refreshBtn = $('refreshBtn');
  if (refreshBtn) refreshBtn.innerHTML = icon('refresh', 18);
  const settingsBtn = $('settingsBtn');
  if (settingsBtn) settingsBtn.innerHTML = icon('sliders', 18);
  const searchIcon = $('searchIcon');
  if (searchIcon) searchIcon.innerHTML = icon('search', 15);
  const fatalRetry = $('fatalRetry');
  if (fatalRetry) fatalRetry.addEventListener('click', boot);
}

async function boot() {
  const splash = $('splash');
  const fatal = $('fatal');
  const app = $('app');
  if (splash) splash.hidden = false;
  if (fatal) fatal.hidden = true;
  if (app) app.hidden = true;
  state.booted = false;

  try {
    const remembered = lastPermanentEmail();
    let path = '/api/bootstrap';
    if (remembered) path += `?permanent=${encodeURIComponent(remembered)}`;
    const data = await api(path);

    state.temp = data.temp || null;
    state.tempError = data.tempError?.message || '';
    state.permanent = data.permanent || null;
    state.permanentError = data.permanentError?.message || '';
    if (data.permanent?.email) rememberPermanent(data.permanent.email);
    else if (remembered && !data.permanent) rememberPermanent('');
    state.savedPermanents = Array.isArray(data.savedPermanents) ? data.savedPermanents : [];
    state.mode = 'temp';

    state.booted = true;
    if (splash) splash.hidden = true;
    if (app) app.hidden = false;
    render();
  } catch (error) {
    state.booted = false;
    if (splash) splash.hidden = true;
    if (app) app.hidden = true;
    if (fatal) fatal.hidden = false;
    const message = $('fatalMessage');
    if (message) message.textContent = error.message || 'Check your connection and try again.';
  }
}

function start() {
  loadLocalSettings();
  loadFilterPreference();
  setupChrome();
  setInterval(tickClock, 1000);
  setInterval(silentPoll, POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) silentPoll();
  });
  window.addEventListener('focus', () => silentPoll());
  window.addEventListener('resize', () => {
    state.compact = window.innerWidth <= 980;
  });
  boot();
}

start();
