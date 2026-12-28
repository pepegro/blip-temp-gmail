export default function HomePage() {
  return (
    <>
      <div id="splash" className="splash" role="status" aria-live="polite">
        <div className="splash-mark" id="splashMark" />
        <h1>Warming up your inbox</h1>
        <p>Blip is reserving a fresh Gmail address and checking that it can receive mail.</p>
        <div className="splash-bar"><span /></div>
      </div>

      <div id="fatal" className="fatal" role="alert" hidden>
        <div className="fatal-icon" id="fatalIcon" />
        <h1>We couldn&apos;t open your inbox</h1>
        <p id="fatalMessage">Check your connection and try again.</p>
        <button type="button" className="btn btn-accent" id="fatalRetry">Try again</button>
      </div>

      <div id="app" className="shell-full mode-full" hidden>
        <header className="topbar site-topbar">
          <div className="brand">
            <span id="brandLogo" />
            <div className="brand-copy">
              <div className="brand-name">Blip<span className="dot">.</span></div>
              <div className="brand-sub">Temp Gmail &amp; permanent email</div>
            </div>
          </div>

          <nav className="site-nav" aria-label="Email type">
            <button type="button" className="nav-tab is-active" data-action="set-mode" data-mode="temp" aria-current="page">Temp Mail</button>
            <button type="button" className="nav-tab" data-action="set-mode" data-mode="permanent">Permanent Email</button>
          </nav>

          <form className="site-search" id="permSearchForm" role="search">
            <span className="site-search-icon" id="searchIcon" aria-hidden="true" />
            <input
              id="permSearchInput"
              name="email"
              type="search"
              placeholder="Search permanent email…"
              aria-label="Search permanent email"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
            />
            <button type="submit" className="btn btn-soft btn-xs" id="permSearchBtn">Open inbox</button>
          </form>

          <div className="topbar-actions">
            <button type="button" className="icon-btn" id="refreshBtn" data-action="refresh" title="Check for new mail" aria-label="Check for new mail" />
            <button type="button" className="icon-btn icon-btn--bordered" id="settingsBtn" data-action="open-settings" title="Settings" aria-label="Settings" />
          </div>
        </header>

        <div className="full-grid">
          <div className="left-col">
            <div id="heroRoot" />
            <section className="inbox-section" id="inboxRoot" aria-label="Inbox" />
            <footer className="legal" id="legalRoot" />
          </div>
          <div className="right-col"><div id="detailRoot" /></div>
        </div>
      </div>

      <div id="overlayRoot" />
      <div id="toastRoot" className="toast-root" role="status" aria-live="polite" />
      <noscript>Blip needs JavaScript enabled to run.</noscript>
    </>
  );
}
