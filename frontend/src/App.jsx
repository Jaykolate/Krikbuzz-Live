import { useEffect, useState } from 'react';
import { fetchHealth } from './api/client.js';

function App() {
  const [healthState, setHealthState] = useState({
    loading: true,
    error: null,
    status: null,
    data: null,
  });

  const loadHealth = async () => {
    setHealthState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const result = await fetchHealth();
      setHealthState({
        loading: false,
        error: null,
        status: result.status,
        data: result.data,
      });
    } catch (err) {
      setHealthState({
        loading: false,
        error: err.message || 'Could not reach backend API.',
        status: null,
        data: null,
      });
    }
  };

  useEffect(() => {
    loadHealth();
  }, []);

  const dbStatus = healthState.data?.database?.status ?? 'unknown';
  const isHealthy = healthState.data?.status === 'ok';

  return (
    <main className="page">
      <section className="card">
        <span className="badge">Phase 1 · Project Setup</span>
        <h1>Krikbuzz Live</h1>
        <p className="subtitle">
          A live cricket match centre powered by React, Node.js, Express, MongoDB, and AI.
        </p>

        <div className="status-panel">
          <div className="status-header">
            <h2>Backend Health Check</h2>
            <button type="button" onClick={loadHealth} disabled={healthState.loading}>
              {healthState.loading ? 'Checking...' : 'Refresh'}
            </button>
          </div>

          {healthState.loading && <p className="muted">Contacting /api/health...</p>}

          {!healthState.loading && healthState.error && (
            <p className="error-text">Unable to connect to backend: {healthState.error}</p>
          )}

          {!healthState.loading && !healthState.error && healthState.data && (
            <dl className="status-grid">
              <div>
                <dt>API Status</dt>
                <dd className={isHealthy ? 'ok' : 'warn'}>
                  {healthState.data.status} (HTTP {healthState.status})
                </dd>
              </div>
              <div>
                <dt>Database</dt>
                <dd className={dbStatus === 'connected' ? 'ok' : 'warn'}>{dbStatus}</dd>
              </div>
              <div>
                <dt>Environment</dt>
                <dd>{healthState.data.environment}</dd>
              </div>
              <div>
                <dt>Uptime</dt>
                <dd>{healthState.data.uptimeSeconds}s</dd>
              </div>
            </dl>
          )}
        </div>
      </section>
    </main>
  );
}

export default App;
