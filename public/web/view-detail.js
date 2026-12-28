// Reading pane and settings sheet view builders.

import { icon } from './icons.js';
import { sanitizeEmailHtml } from './view-inbox.js';
import {
  escapeHtml as esc,
  parseFrom,
  senderInitial,
  avatarTone,
  formatFullDate,
  formatCountdown
} from './util.js';

function ghostMailArt() {
  return `<svg viewBox="0 0 230 176" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <linearGradient id="blip-ghost" x1="56" y1="42" x2="176" y2="150" gradientUnits="userSpaceOnUse">
        <stop stop-color="#2B6252"/><stop offset="1" stop-color="#143A30"/>
      </linearGradient>
    </defs>
    <circle cx="115" cy="92" r="74" fill="#173C33" fill-opacity=".05"/>
    <circle cx="115" cy="92" r="57" stroke="#173C33" stroke-opacity=".13" stroke-width="1.6" stroke-dasharray="3 8"/>
    <g transform="rotate(-7 115 95)">
      <rect x="44" y="48" width="128" height="88" rx="18" fill="#FFFDF9" stroke="#DED4C4"/>
    </g>
    <g transform="rotate(5 120 92)">
      <rect x="62" y="42" width="128" height="92" rx="19" fill="url(#blip-ghost)"/>
      <circle cx="84" cy="68" r="12" fill="#FFF7EA" fill-opacity=".16"/>
      <rect x="104" y="60" width="52" height="6" rx="3" fill="#FFF7EA" fill-opacity=".66"/>
      <rect x="104" y="72" width="34" height="5" rx="2.5" fill="#FFF7EA" fill-opacity=".3"/>
      <rect x="78" y="92" width="96" height="26" rx="9" fill="#FFF7EA" fill-opacity=".12"/>
      <rect x="88" y="102" width="9" height="6" rx="2" fill="#FFB596"/>
      <rect x="102" y="102" width="9" height="6" rx="2" fill="#FFB596"/>
      <rect x="116" y="102" width="9" height="6" rx="2" fill="#FFB596"/>
      <rect x="136" y="102" width="9" height="6" rx="2" fill="#FFF7EA" fill-opacity=".5"/>
      <rect x="150" y="102" width="9" height="6" rx="2" fill="#FFF7EA" fill-opacity=".5"/>
      <g class="float-pill--two">
        <circle cx="187" cy="49" r="17" fill="#FF5B2E" stroke="#F8F3E9" stroke-width="4"/>
        <path d="M187 41.5v15M179.5 49h15" stroke="#FFF7EA" stroke-width="3.2" stroke-linecap="round"/>
      </g>
      <g class="float-pill--one">
        <rect x="24" y="109" width="58" height="25" rx="12.5" fill="#FFFDF9" stroke="#DED4C4"/>
        <circle cx="36" cy="121.5" r="5" fill="#FF5B2E"/>
        <rect x="46" y="118.5" width="26" height="5" rx="2.5" fill="#C9C0B1"/>
      </g>
    </g>
    <path class="spark" d="M195 104c1.2 3.3 2 4.1 5.3 5.3-3.3 1.2-4.1 2-5.3 5.3-1.2-3.3-2-4.1-5.3-5.3 3.3-1.2 4.1-2 5.3-5.3Z" fill="#FF5B2E" fill-opacity=".8"/>
    <path class="spark" d="M39 65c.9 2.5 1.5 3.1 4 4-2.5.9-3.1 1.5-4 4-.9-2.5-1.5-3.1-4-4 2.5-.9 3.1-1.5 4-4Z" fill="#173C33" fill-opacity=".42"/>
  </svg>`;
}

function renderPlaceholder() {
  return `<div class="detail-empty">
    ${ghostMailArt()}
    <h2>Your inbox, in focus</h2>
    <p>Pick a message on the left to read it here. When a verification email arrives, Blip lifts the code out so you can copy it in one click.</p>
    <div class="tip-row">
      <span class="tip-chip">${icon('key', 13)} Codes found automatically</span>
      <span class="tip-chip">${icon('shield', 13)} Remote images blocked</span>
      <span class="tip-chip">${icon('clock', 13)} Temp messages auto-delete after 24h</span>
    </div>
  </div>`;
}

function renderEmailBody(state, message) {
  if (state.detailLoading) {
    return `<div class="detail-loading"><span class="spinner"></span> Fetching the message…</div>`;
  }

  const detailError = state.detailError || message.detailError;
  if (detailError) {
    return `<div class="detail-error" role="alert">
      ${icon('alert', 17)}
      <div>
        <strong>Couldn't load this message</strong>
        <p>${esc(detailError)}</p>
        <button type="button" class="btn btn-ghost btn-xs" data-action="retry-detail" data-id="${esc(message.id)}">${icon('retry', 12)} Try again</button>
      </div>
    </div>`;
  }

  if (!message.detailLoaded) {
    return `<div class="detail-loading"><span class="spinner"></span> Fetching the message…</div>`;
  }

  let inner = '';
  if (message.bodyHtml) {
    const safe = sanitizeEmailHtml(message.bodyHtml);
    const hasText = safe.replace(/<[^>]*>/g, '').replace(/&nbsp;|\s/g, '').length > 0;
    if (hasText) {
      inner = `<div class="email-body" id="emailBody">${safe}</div>`;
    }
  }
  if (!inner) {
    const plain = message.bodyText || '';
    const fallbackText = plain && plain.trim() ? plain : 'This message has no readable content.';
    inner = `<div class="email-body email-body--plain" id="emailBody">${esc(fallbackText)}</div>`;
  }

  return `<div class="email-paper">
    <div class="email-paper-head">
      <span>Email content</span>
      <span class="blocked-note">${icon('shield', 11)} Remote images blocked</span>
    </div>
    ${inner}
  </div>`;
}

export function renderDetail(state, { isPopup = false } = {}) {
  const active = state.snapshot?.active;
  if (!active) return '';
  const messages = Array.isArray(state.snapshot.messages) ? state.snapshot.messages : [];
  const selected = messages.find((m) => m.id === state.selectedId) || null;

  if (!selected) return isPopup ? '' : renderPlaceholder();

  const sender = parseFrom(selected.from);
  const initial = senderInitial(selected.from);
  const tone = avatarTone(selected.from);
  const showSenderEmail = sender.email && sender.email.toLowerCase() !== sender.name.toLowerCase();
  const codeClass = selected.otp && selected.otp.length > 12 ? ' is-small' : selected.otp && selected.otp.length > 8 ? ' is-medium' : '';

  const codePanel = selected.otp
    ? `<div class="code-panel">
        <div class="code-head">
          <span class="code-label">${icon('key', 12)} Verification code</span>
          <span class="code-from">${esc(sender.name)}</span>
        </div>
        <div class="code-line">
          <div class="code-value${codeClass}">${esc(selected.otp)}</div>
          <div class="code-actions">
            <button type="button" class="btn btn-accent btn-sm" data-action="copy-otp" data-code="${esc(selected.otp)}" aria-label="Copy code ${esc(selected.otp)}">
              <span class="label-default">${icon('copy', 14)} Copy code</span>
              <span class="label-copied">${icon('check', 14)} Copied</span>
            </button>
          </div>
        </div>
      </div>`
    : '';

  const attachmentNote = selected.attachments
    ? `<div class="detail-note">${icon('fileText', 13)} This email may include attachments. Blip doesn't download attachments.</div>`
    : '';

  return `<article class="detail-card" aria-label="Email message">
    <div class="detail-bar">
      <button type="button" class="btn btn-quiet btn-sm" data-action="back" aria-label="Back to inbox" title="Back to inbox">
        ${icon('arrowLeft', 15)}<span class="back-label">Back</span>
      </button>
      <span class="detail-kicker">Message</span>
      <span class="spacer"></span>
      ${selected.read ? `<span class="read-badge">${icon('check', 11)} Read</span>` : ''}
    </div>
    <div class="detail-head">
      <span class="avatar avatar--lg tone-${tone}" aria-hidden="true">${esc(initial)}</span>
      <div class="detail-sender">
        <div class="detail-from">${esc(sender.name)}</div>
        ${showSenderEmail ? `<div class="detail-email">${esc(sender.email)}</div>` : ''}
      </div>
      <div class="detail-date">${esc(formatFullDate(selected.timestamp))}</div>
    </div>
    <h1 class="detail-subject">${esc(selected.subject)}</h1>
    ${codePanel}
    ${attachmentNote}
    ${renderEmailBody(state, selected)}
    <div class="detail-foot">
      <button type="button" class="btn btn-ghost btn-sm" data-action="back">
        ${icon('arrowLeft', 13)}<span class="back-label">Back to inbox</span>
      </button>
      <button type="button" class="btn btn-ghost btn-sm" data-action="copy-address" title="Copy this inbox's address">
        <span class="label-default">${icon('copy', 13)} Copy email</span><span class="label-copied">${icon('check', 13)} Copied</span>
      </button>
    </div>
  </article>`;
}

function renderSavedPermanent(item, state) {
  const active = state.mode === 'permanent' && state.permanent?.email === item.email;
  return `<div class="saved-item ${active ? 'is-active' : ''}">
    <button type="button" class="saved-open" data-action="open-permanent" data-email="${esc(item.email)}" aria-label="Open permanent inbox ${esc(item.email)}">
      <span class="saved-icon is-private">${icon('lock', 13)}</span>
      <span class="saved-info">
        <span class="saved-addr">${esc(item.email)}</span>
        <span class="saved-meta">
          <span>Permanent inbox</span>
          ${active ? '<span>· Current</span>' : ''}
          ${item.unread ? `<span class="unread-chip" title="${item.unread} unread">${item.unread}</span>` : ''}
        </span>
      </span>
    </button>
  </div>`;
}

function prefRow(key, title, description, enabled, busyKey, state) {
  const busy = Boolean(state.busy?.[busyKey]);
  return `<div class="pref-row">
    <div class="pref-copy"><strong>${title}</strong><span>${description}</span></div>
    <button type="button" class="toggle ${enabled ? 'is-on' : ''}" role="switch" aria-checked="${enabled}" aria-label="${title}" data-action="toggle-setting" data-key="${key}" ${busy ? 'disabled' : ''}></button>
  </div>`;
}

export function renderSettings(state) {
  if (!state.settingsOpen) return '';
  const settings = state.settings || {};
  const saved = Array.isArray(state.savedPermanents) ? state.savedPermanents : [];
  const busy = Boolean(state.busy?.hero);
  const mode = state.mode;

  return `<div class="overlay" id="settingsOverlay">
    <div class="sheet" role="dialog" aria-modal="true" aria-label="Blip settings">
      <div class="sheet-head">
        <h2>Settings</h2>
        <button type="button" class="icon-btn" data-action="close-settings" title="Close settings" aria-label="Close settings">${icon('x', 18)}</button>
      </div>
      <div class="sheet-body" id="sheetBody">
        <section class="sheet-section">
          <h3>Inbox type</h3>
          <p class="sheet-sub">Switch whenever you like. Permanent addresses stay in the list below and can be reopened from the search bar above.</p>
          <div class="provider-card ${mode === 'temp' ? 'is-active' : ''}">
            <span class="provider-glyph is-gmail">G</span>
            <div class="provider-copy">
              <div class="provider-name">Temp Gmail ${mode === 'temp' ? '<span class="active-pill">Current</span>' : ''}</div>
              <div class="provider-desc">Real @gmail.com address. Each address gets its own inbox, 24h lifetime, messages auto-delete after 24h.</div>
            </div>
            <button type="button" class="btn btn-soft btn-xs" data-action="set-mode" data-mode="temp" ${busy ? 'disabled' : ''}>Open</button>
          </div>
          <div class="provider-card ${mode === 'permanent' ? 'is-active' : ''}">
            <span class="provider-glyph is-private">${icon('mail', 16)}</span>
            <div class="provider-copy">
              <div class="provider-name">Permanent email ${mode === 'permanent' ? '<span class="active-pill">Current</span>' : ''}</div>
              <div class="provider-desc">$1 one-time. A permanent @gmail.com address (letters + numbers) with its own inbox; messages are kept, never auto-deleted.</div>
            </div>
            <button type="button" class="btn btn-ghost btn-xs" data-action="generate-permanent" ${busy ? 'disabled' : ''}>Generate</button>
          </div>
        </section>

        <section class="sheet-section">
          <h3>Preferences</h3>
          ${prefRow('autoRefresh', 'Auto-refresh', 'Check the active inbox every 5 seconds while this page is open.', settings.autoRefresh !== false, 'setting:autoRefresh', state)}
          ${prefRow('notify', 'Desktop notifications', 'Tell you when a new email or code arrives while this tab is in the background.', settings.notify !== false, 'setting:notify', state)}
          ${prefRow('autoCopy', 'Auto-copy new codes', 'Put freshly detected codes on your clipboard automatically.', settings.autoCopy === true, 'setting:autoCopy', state)}
        </section>

        <section class="sheet-section">
          <h3>Saved permanent inboxes <span class="count-pill">${saved.length}</span></h3>
          <p class="sheet-sub">Generated from this browser. Anyone who knows a permanent address can open it from the search bar above.</p>
          <div class="saved-list">
            ${saved.length
              ? saved.map((item) => renderSavedPermanent(item, state)).join('')
              : '<p class="sheet-sub">No permanent inboxes yet. Generate one from the Permanent Email tab.</p>'}
          </div>
        </section>

        <section class="sheet-section">
          <h3>Privacy</h3>
          <p class="privacy-copy"><strong>Temp Gmail is free.</strong> Addresses are generated by our own API and stored in your Supabase database; temp messages auto-delete after 24 hours. <strong>Permanent email is $1</strong> (paid over UPI, approved manually) and is kept in your Supabase database until you delete it. Both use real @gmail.com addresses delivered through Gmail.</p>
        </section>
      </div>
      <div class="sheet-foot">Blip 1.0.0 · Not affiliated with Google, Emailnator or temp-mail.io</div>
    </div>
  </div>`;
}
