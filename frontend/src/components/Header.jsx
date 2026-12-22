export function Header({ connectionState, user, onOpenAuth, onLogout }) {
  const statusLabel =
    connectionState === 'live'
      ? 'LIVE'
      : connectionState === 'reconnecting'
        ? 'RECONNECTING'
        : 'CONNECTING';

  const statusClass =
    connectionState === 'live' ? 'conn-live' : 'conn-reconnecting';

  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">K</div>
        <div>
          <h1 className="brand-title">Krikbuzz Live</h1>
          <span className="brand-sub">AI Match Centre</span>
        </div>
      </div>

      <div className="topbar-actions">
        <span className={`conn-pill ${statusClass}`} title={`WebSocket: ${connectionState}`}>
          <span className="pulse-dot" />
          {statusLabel}
        </span>

        {user ? (
          <div className="user-chip">
            <span className="user-name">{user.name}</span>
            {user.role === 'admin' && <span className="role-tag">ADMIN</span>}
            <button type="button" className="btn-ghost" onClick={onLogout}>
              Logout
            </button>
          </div>
        ) : (
          <button type="button" className="btn-primary btn-sm" onClick={onOpenAuth}>
            Sign In
          </button>
        )}
      </div>
    </header>
  );
}
