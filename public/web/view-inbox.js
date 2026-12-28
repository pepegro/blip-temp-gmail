// Pure view builders for the banner, address card, inbox list and footer.

import { icon } from './icons.js';
import {
  escapeHtml as esc,
  parseFrom,
  senderInitial,
  avatarTone,
  formatShortDate,
  formatCountdown,
  gmailParts
} from './util.js';

export function sanitizeEmailHtml(html) {
  const source = String(html || '');
  if (!source) return '';
  if (typeof DOMPurify === 'undefined') return `<p>${esc(source.replace(/<[^>]+>/g, ' '))}</p>`;

  const clean = DOMPurify.sanitize(source, {
    ALLOWED_TAGS: [
      'a', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'ins', 'mark', 'small', 'sub', 'sup',
      'p', 'br', 'div', 'span', 'blockquote', 'pre', 'code', 'hr',
      'ul', 'ol', 'li', 'dl', 'dt', 'dd',
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'center', 'font',
      'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col',
      'section', 'article', 'header', 'footer', 'main', 'aside', 'figure', 'figcaption'
    ],
    ALLOWED_ATTR: ['href', 'title', 'colspan', 'rowspan', 'align', 'valign', 'width', 'height', 'dir', 'lang'],
    ALLOW_DATA_ATTR: false
  });

  // Second pass in an inert document: force safe links, drop presentational residue.
  const doc = new DOMParser().parseFromString(`<div id="blip-root">${clean}</div>`, 'text/html');
  const root = doc.getElementById('blip-root');
  if (!root) return '';

  root.querySelectorAll('a').forEach((anchor) => {
    const href = (anchor.getAttribute('href') || '').trim();
    if (!/^https?:\/\//i.test(href)) {
      anchor.replaceWith(...Array.from(anchor.childNodes));
      return;
    }
    anchor.setAttribute('href', href);
    anchor.setAttribute('target', '_blank');
    anchor.setAttribute('rel', 'noopener noreferrer nofollow');
  });

  root.querySelectorAll('font').forEach((font) => {
    font.removeAttribute('face');
    font.removeAttribute('size');
  });

  root.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || ['style', 'src', 'srcset', 'background', 'id', 'class', 'color', 'bgcolor'].includes(name)) {
        el.removeAttribute(attr.name);
      } else if ((name === 'width' || name === 'height') && !/^\d{1,4}(%|px)?$/.test(attr.value.trim())) {
        el.removeAttribute(attr.name);
      }
    }
  });

  return root.innerHTML;
}

export function emptyArt() {
  return `<svg viewBox="0 0 220 150" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <linearGradient id="blip-env" x1="70" y1="58" x2="156" y2="132" gradientUnits="userSpaceOnUse">
        <stop stop-color="#24594B"/><stop offset="1" stop-color="#12352B"/>
      </linearGradient>
    </defs>
    <circle class="pulse-ring" cx="110" cy="88" r="49" stroke="#FF5B2E" stroke-opacity=".26" stroke-width="2" stroke-dasharray="4 7"/>
    <circle cx="110" cy="90" r="66" fill="#173C33" fill-opacity=".045"/>
    <ellipse cx="110" cy="137" rx="52" ry="6" fill="#171A17" fill-opacity=".08"/>
    <g class="float-pill float-pill--one">
      <rect x="8" y="24" width="86" height="26" rx="13" fill="#FFFDF9" stroke="#DED4C4"/>
      <circle cx="21" cy="37" r="6" fill="#173C33"/>
      <path d="M18 36.5 21 39l3-2.5" stroke="#FFF7EA" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="32" y="40.5" font-family="'DM Mono', monospace" font-size="9.5" fill="#173C33">@gmail.com</text>
    </g>
    <g class="float-pill float-pill--two">
      <rect x="150" y="72" width="62" height="25" rx="12.5" fill="#FF5B2E"/>
      <text x="163" y="88" font-family="'DM Mono', monospace" font-size="10.5" fill="#FFF7EA" letter-spacing="1">123456</text>
    </g>
    <path class="spark" d="M43 78c1.6 4.4 2.6 5.4 7 7-4.4 1.6-5.4 2.6-7 7-1.6-4.4-2.6-5.4-7-7 4.4-1.6 5.4-2.6 7-7Z" fill="#FF5B2E" fill-opacity=".72"/>
    <path class="spark" d="M180 38c1.1 3 1.8 3.7 4.8 4.8-3 1.1-3.7 1.8-4.8 4.8-1.1-3-1.8-3.7-4.8-4.8 3-1.1 3.7-1.8 4.8-4.8Z" fill="#173C33" fill-opacity=".34"/>
    <g class="envelope">
      <rect x="67" y="58" width="88" height="70" rx="17" fill="#FFFDF9" stroke="#DED4C4"/>
      <path d="M78 72 111 97l33-25" stroke="#FF5B2E" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      <rect x="66" y="62" width="90" height="63" rx="15" fill="url(#blip-env)"/>
      <path d="M74 75 111 103l37-28" stroke="#FFF7EA" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round"/>
      <rect x="82" y="107" width="32" height="5" rx="2.5" fill="#FFF7EA" fill-opacity=".26"/>
      <circle cx="159" cy="124" r="15" fill="#FF5B2E" stroke="#F4F0E7" stroke-width="4.5"/>
      <path d="M159 117.2v13.6M152.2 124h13.6" stroke="#FFF7EA" stroke-width="3.4" stroke-linecap="round"/>
    </g>
  </svg>`;
}

function renderGmailHero(state, active, parts, expired) {
  const remaining = Math.max(0, Number(active.expiresAt) - Number(state.snapshot.now || Date.now()));
  const busy = Boolean(state.busy?.hero);
  const chip = expired ? 'Expired' : 'Temp Gmail';
  const emailLength = String(active.email || '').length;
  const addressSize = emailLength > 31 ? ' is-xlong' : emailLength > 24 ? ' is-long' : '';

  // A complete address is generated on the server and replaced as a whole on "Generate new".
  const local = active.email.split('@')[0] || active.email;
  const address = `<div class="address-row">
      <div class="address-display${addressSize}" data-address="${esc(active.email)}">
        <span class="local" data-local>${esc(local)}</span><span class="suffix">@gmail.com</span>
      </div>
    </div>`;

  let meta;
  if (expired) {
    meta = `<span>${icon('clock', 12)} Expired — Gmail inboxes last 24 hours</span>`;
  } else {
    meta = `<span>${icon('clock', 12)} Expires in <span data-countdown>${formatCountdown(remaining)}</span></span>
      <span>${icon('trash', 12)} Messages auto-delete after 24h</span>`;
  }

  let hint = '';
  if (expired) {
    hint = `<div class="edit-hint">This address can no longer receive mail. Generate a new Gmail address to keep going.</div>`;
  }

  let actions;
  if (expired) {
    actions = `<div class="hero-actions">
      <button type="button" class="btn btn-light" data-action="generate-temp" ${busy ? 'disabled' : ''}>
        ${busy ? '<span class="spinner"></span> Generating…' : `${icon('refresh', 14)} Generate new Gmail`}
      </button>
    </div>`;
  } else {
    actions = `<div class="hero-actions">
      <button type="button" class="btn btn-light" data-action="copy-address">
        <span class="label-default">${icon('copy', 14)} Copy email</span>
        <span class="label-copied">${icon('check', 14)} Copied</span>
      </button>
      <button type="button" class="btn btn-glass" data-action="generate-temp" ${busy ? 'disabled' : ''} title="Replace the whole Gmail address with a new one">
        ${busy ? '<span class="spinner"></span> Generating…' : `${icon('refresh', 14)} Generate new`}
      </button>
    </div>`;
  }

  return `<section class="hero ${expired ? 'is-expired' : ''}" aria-label="Your temporary Gmail address">
    <div class="hero-top">
      <span class="eyebrow">Your temp Gmail</span>
      <span class="hero-chip ${expired ? 'is-expired' : ''}"><span class="mini-dot"></span>${chip}</span>
    </div>
    ${address}
    <div class="hero-meta">${meta}</div>
    ${hint}
    ${actions}
  </section>`;
}

function renderPermanentHero(state, active) {
  const busy = Boolean(state.busy?.hero);
  const local = active.email.split('@')[0] || active.email;
  const domain = active.email.split('@')[1] || '';
  const payment = state.payment;
  const paymentBlock = payment
    ? `<div class="pay-panel" role="group" aria-label="Pay for this permanent email">
        <div class="pay-head">
          <span class="pay-title">${icon('creditCard', 13)} $1 — one-time, permanent email</span>
          <span class="pay-status ${payment.status === 'paid' ? 'is-paid' : ''}">${payment.status === 'paid' ? 'Paid' : 'Awaiting payment'}</span>
        </div>
        <div class="pay-body">
          <img class="pay-qr" src="${esc(payment.qrDataUrl || '')}" alt="UPI QR code for ${esc(payment.email || '')}" width="110" height="110" />
          <div class="pay-copy">
            <div class="pay-line">Pay <strong>$1 (₹${esc(String(payment.amountInr ?? 90))})</strong> over UPI, then we approve it.</div>
            <div class="pay-line pay-mono">UPI ID: ${esc(payment.vpa || '')}</div>
            <div class="pay-line pay-mono">Note: ${esc(payment.note || '')}</div>
            <button type="button" class="btn btn-ghost btn-xs" data-action="copy-upi" data-vpa="${esc(payment.vpa || '')}">${icon('copy', 11)} Copy UPI ID</button>
          </div>
        </div>
      </div>`
    : '';

  return `<section class="hero" aria-label="Your permanent email address">
    <div class="hero-top">
      <span class="eyebrow">Your permanent address</span>
      <span class="hero-chip"><span class="mini-dot"></span>Permanent · Gmail</span>
    </div>
    <div class="address-row">
      <div class="address-display${String(active.email || '').length > 30 ? ' is-long' : ''}" data-address="${esc(active.email)}">
        <span class="local" data-local>${esc(local)}</span><span class="suffix">@gmail.com</span>
      </div>
    </div>
    <div class="hero-meta">
      <span>${icon('mail', 12)} Real @gmail.com address, letters + numbers</span>
      <span>${icon('archive', 12)} Permanent — messages are kept until deleted</span>
    </div>
    ${paymentBlock}
    <div class="hero-actions">
      <button type="button" class="btn btn-light" data-action="copy-address">
        <span class="label-default">${icon('copy', 14)} Copy email</span>
        <span class="label-copied">${icon('check', 14)} Copied</span>
      </button>
      <button type="button" class="btn btn-glass" data-action="generate-permanent" ${busy ? 'disabled' : ''}>
        ${busy ? '<span class="spinner"></span> Generating…' : `${icon('plus', 14)} Generate another`}
      </button>
    </div>
    <div class="hero-note">${icon('info', 12)} Use the search box above to reopen this inbox from any device: <strong>${esc(active.email)}</strong></div>
  </section>`;
}

function renderGmailWelcome(state, error) {
  const busy = Boolean(state.busy?.hero);
  return `<section class="hero hero--welcome" aria-label="Generate a temporary Gmail address">
    <div class="hero-top">
      <span class="eyebrow">Your temp Gmail</span>
      <span class="hero-chip"><span class="mini-dot"></span>Ready to generate</span>
    </div>
    <h2 class="welcome-title">Get a fresh @gmail.com address in one click</h2>
    <p class="welcome-copy">Every address is a complete new Gmail name with its own inbox, saved for 24 hours. Messages older than 24 hours are deleted automatically.</p>
    ${error ? `<div class="hero-welcome-error" role="alert">${icon('alert', 14)} ${esc(error)}</div>` : ''}
    <div class="hero-actions">
      <button type="button" class="btn btn-light" data-action="generate-temp" ${busy ? 'disabled' : ''}>
        ${busy ? '<span class="spinner"></span> Generating…' : `${icon('sparkles', 14)} Generate Gmail`}
      </button>
    </div>
  </section>`;
}

function renderPermanentWelcome(state, error) {
  const busy = Boolean(state.busy?.hero);
  return `<section class="hero hero--welcome" aria-label="Generate a permanent email address">
    <div class="hero-top">
      <span class="eyebrow">Permanent email</span>
      <span class="hero-chip"><span class="mini-dot"></span>Permanent · Gmail</span>
    </div>
    <h2 class="welcome-title">An address that stays yours — $1</h2>
    <p class="welcome-copy">Generate a permanent @gmail.com address (letters + numbers only) with its own inbox. Unlike temp mail, its messages are never auto-deleted. Pay $1 over UPI and it is yours to keep; reopen it anytime by typing the address into the search bar above.</p>
    ${error ? `<div class="hero-welcome-error" role="alert">${icon('alert', 14)} ${esc(error)}</div>` : ''}
    <div class="hero-actions">
      <button type="button" class="btn btn-light" data-action="generate-permanent" ${busy ? 'disabled' : ''}>
        ${busy ? '<span class="spinner"></span> Generating…' : `${icon('plus', 14)} Generate permanent email`}
      </button>
    </div>
  </section>`;
}

export function renderWelcome(state, mode) {
  return mode === 'permanent' ? renderPermanentWelcome(state, state.permanentError) : renderGmailWelcome(state, state.tempError);
}

export function renderHero(state) {
  const snapshot = state.snapshot;
  const active = snapshot?.active;
  if (!active) return '';
  const now = Number(snapshot.now || Date.now());
  // Temp and permanent inboxes are both Gmail now; tell them apart by kind.
  if (active.kind === 'permanent') {
    return renderPermanentHero(state, active);
  }
  const expired = active.expiresAt && now >= Number(active.expiresAt);
  return renderGmailHero(state, active, gmailParts(active), expired);
}

function relativeChecked(lastSync, now) {
  if (!lastSync) return 'not yet';
  const seconds = Math.max(0, Math.floor((now - lastSync) / 1000));
  if (seconds < 8) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ago`;
}

function renderEmptyState(hasMessages, filter, active) {
  if (hasMessages && filter === 'codes') {
    return `<div class="empty">
      <div class="empty-art">${emptyArt()}</div>
      <h3>No codes yet</h3>
      <p>When a verification email arrives, Blip pulls the one-time code out and highlights it here. Other mail is waiting under “All”.</p>
      <div class="empty-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-action="set-filter" data-filter="all">${icon('inbox', 13)} Show all mail</button>
      </div>
    </div>`;
  }

  const isGmail = active?.provider === 'gmail';
  const isPermanent = active?.kind === 'permanent';
  const copy = isPermanent
    ? 'Share your permanent address and Blip will catch the verification email here. Messages stay in this inbox until deleted.'
    : 'Paste your Gmail address into a sign-up form and Blip will catch the verification email here. Temp messages are deleted automatically after 24 hours.';
  return `<div class="empty">
    <div class="empty-art">${emptyArt()}</div>
    <h3>Listening for your first email</h3>
    <p>${copy}</p>
    <div class="empty-actions">
      <button type="button" class="btn btn-accent btn-sm" data-action="copy-address"><span class="label-default">${icon('copy', 13)} Copy email</span><span class="label-copied">${icon('check', 13)} Copied</span></button>
    </div>
  </div>`;
}

export function renderInbox(state) {
  const snapshot = state.snapshot;
  const active = snapshot?.active;
  if (!active) return '';
  const sync = snapshot.sync || {};
  const settings = snapshot.settings || {};
  const now = Number(snapshot.now || Date.now());
  const expired = active.provider === 'gmail' && sync.status === 'expired';
  const isError = sync.status === 'error';
  const all = Array.isArray(snapshot.messages) ? snapshot.messages : [];
  const codes = all.filter((m) => m.otp);
  const filter = state.filter === 'codes' ? 'codes' : 'all';
  const visible = filter === 'codes' ? codes : all;
  const providerLabel = active.provider === 'gmail'
    ? active.kind === 'permanent'
      ? 'Permanent email · @gmail.com · messages kept until deleted'
      : 'Gmail · individual inbox · auto-deletes in 24h'
    : 'Permanent email · private inbox · not @gmail.com';

  let statusClass = '';
  let statusText;
  if (expired) {
    statusClass = ' is-paused';
    statusText = 'Inbox expired';
  } else if (isError) {
    statusClass = ' is-error';
    statusText = 'Sync needs attention';
  } else if (settings.autoRefresh === false) {
    statusClass = ' is-paused';
    statusText = `Auto-refresh paused · checked ${relativeChecked(sync.lastSync, now)}`;
  } else if (!sync.initialized) {
    statusText = 'Checking your inbox…';
  } else {
    statusText = `Listening for mail · checked ${relativeChecked(sync.lastSync, now)}`;
  }

  let inlineError = '';
  if (expired) {
    inlineError = `<div class="inline-error" role="alert">
      ${icon('alert', 16)}
      <div><strong>This Gmail inbox has expired.</strong> Gmail addresses last 24 hours and their messages are deleted automatically. Generate a new address to keep receiving codes.<br />
        <button type="button" class="btn btn-accent btn-xs" data-action="generate-temp" ${state.busy?.hero ? 'disabled' : ''}>${icon('refresh', 12)} Generate new Gmail</button>
      </div>
    </div>`;
  } else if (isError && sync.error) {
    inlineError = `<div class="inline-error" role="alert">
      ${icon('alert', 16)}
      <div><strong>Couldn't refresh.</strong> ${esc(sync.error.message || 'The mail service did not respond.')}<br />
        <button type="button" class="btn btn-ghost btn-xs" data-action="refresh" ${state.busy?.refresh ? 'disabled' : ''}>${icon('retry', 12)} Try again</button>
      </div>
    </div>`;
  }

  const rows = visible
    .map((message) => {
      const sender = parseFrom(message.from);
      const initial = senderInitial(message.from);
      const tone = avatarTone(message.from);
      const snippet = message.detailLoaded
        ? message.snippet || 'No preview available.'
        : message.detailError || 'Open to load this message.';
      return `<article class="msg ${message.read ? '' : 'is-unread'}" role="button" tabindex="0"
          data-action="open-message" data-id="${esc(message.id)}" aria-label="Open email from ${esc(sender.name)}: ${esc(message.subject)}">
        <span class="avatar tone-${tone}" aria-hidden="true">${esc(initial)}</span>
        <div class="msg-main">
          <div class="msg-top">
            <span class="msg-from" title="${esc(message.from)}">${esc(sender.name)}</span>
            <span class="msg-top-right">
              <span class="msg-time">${esc(formatShortDate(message.timestamp, now))}</span>
              ${message.read ? '' : '<span class="unread-dot" title="Unread"></span>'}
            </span>
          </div>
          <div class="msg-subject">${esc(message.subject)}</div>
          <div class="msg-snippet">${esc(snippet)}</div>
          ${message.otp ? `<div class="msg-otp-row">
            <span class="otp-badge">${icon('key', 12)}<span>Code</span><strong>${esc(message.otp)}</strong></span>
            <button type="button" class="copy-code" data-action="copy-otp" data-code="${esc(message.otp)}" aria-label="Copy code ${esc(message.otp)}"><span class="label-default">${icon('copy', 11)} Copy</span><span class="label-copied">${icon('check', 11)} Copied</span></button>
          </div>` : ''}
        </div>
      </article>`;
    })
    .join('');

  return `<div class="inbox-toolbar">
      <div class="inbox-heading">
        <h2>Inbox</h2>
        <span class="count-pill" title="Messages in this inbox">${all.length}</span>
      </div>
      <div class="filters" role="tablist" aria-label="Filter messages">
        <button type="button" role="tab" aria-selected="${filter === 'all'}" class="filter-btn ${filter === 'all' ? 'is-active' : ''}" data-action="set-filter" data-filter="all">All <span class="fcount">${all.length}</span></button>
        <button type="button" role="tab" aria-selected="${filter === 'codes'}" class="filter-btn ${filter === 'codes' ? 'is-active' : ''}" data-action="set-filter" data-filter="codes">Codes <span class="fcount">${codes.length}</span></button>
      </div>
    </div>
    <div class="inbox-subline">
      <span class="live-status${statusClass}"><span class="live-dot"></span><span>${esc(statusText)}</span></span>
      <span class="provider-hint">${esc(providerLabel)}</span>
    </div>
    ${inlineError}
    ${visible.length ? `<div class="msg-list">${rows}</div>` : renderEmptyState(all.length > 0, filter, active)}`;
}

export function renderLegal(active) {
  if (active?.kind === 'permanent') {
    return `${icon('shield', 13)}<span><strong>Permanent email — $1.</strong> Kept in your Supabase database until deleted. Anyone who knows the address can open its inbox from the search box.</span>`;
  }
  return `${icon('shield', 13)}<span><strong>Temp Gmail — free.</strong> Generated and stored by our own API; messages auto-delete after 24 hours. Don't use it for banking, work, or accounts you want to keep.</span>`;
}
