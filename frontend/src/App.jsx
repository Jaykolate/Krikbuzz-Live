import { useState } from 'react';
import { AskMatchPanel } from './components/AskMatchPanel.jsx';
import { AuthModal } from './components/AuthModal.jsx';
import { CommentaryFeed } from './components/CommentaryFeed.jsx';
import { FanChatPanel } from './components/FanChatPanel.jsx';
import { Header } from './components/Header.jsx';
import { LeaderboardPanel } from './components/LeaderboardPanel.jsx';
import { PredictionsPanel } from './components/PredictionsPanel.jsx';
import { Scoreboard } from './components/Scoreboard.jsx';
import { useAuth } from './hooks/useAuth.js';
import { useMatchLive } from './hooks/useMatchLive.js';

const DEMO_MATCH_ID = 'demo';

const SIDE_TABS = [
  { key: 'predict', label: 'Predict' },
  { key: 'leaderboard', label: 'Board' },
  { key: 'chat', label: 'Chat' },
  { key: 'ask', label: 'Ask AI' },
];

function App() {
  const { user, login, signup, logout } = useAuth();
  const {
    match,
    innings,
    balls,
    leaderboard,
    chatMessages,
    openPrediction,
    loading,
    error,
    connectionState,
    reload,
    refreshPredictionsMeta,
  } = useMatchLive(DEMO_MATCH_ID);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [activeSideTab, setActiveSideTab] = useState('predict');

  return (
    <div className="app-shell">
      <Header
        connectionState={connectionState}
        user={user}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={logout}
      />

      <main className="main-container">
        {loading && !match ? (
          <section className="card loading-state">
            <div className="spinner" aria-hidden="true" />
            <p>Connecting to live match centre...</p>
          </section>
        ) : error && !match ? (
          <section className="card error-state">
            <h2>Unable to Load Match</h2>
            <p className="muted">{error}</p>
            <button type="button" className="btn-primary" onClick={reload}>
              Retry Connection
            </button>
          </section>
        ) : (
          <div className="match-grid">
            <div className="main-column">
              {error && (
                <div className="alert alert-warn">
                  Connection issue: {error}{' '}
                  <button type="button" className="btn-inline" onClick={reload}>
                    Retry
                  </button>
                </div>
              )}
              <Scoreboard match={match} innings={innings} balls={balls} />
              <CommentaryFeed balls={balls} />
            </div>

            <aside className="side-column">
              <div className="card side-card">
                <nav className="side-tabs" aria-label="Match centre panels">
                  {SIDE_TABS.map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      className={activeSideTab === tab.key ? 'side-tab active' : 'side-tab'}
                      onClick={() => setActiveSideTab(tab.key)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </nav>

                {activeSideTab === 'predict' && (
                  <PredictionsPanel
                    matchId={DEMO_MATCH_ID}
                    match={match}
                    user={user}
                    openPrediction={openPrediction}
                    onRequireAuth={() => setAuthModalOpen(true)}
                    onSubmitted={refreshPredictionsMeta}
                  />
                )}

                {activeSideTab === 'leaderboard' && (
                  <LeaderboardPanel leaderboard={leaderboard} />
                )}

                {activeSideTab === 'chat' && (
                  <FanChatPanel
                    matchId={DEMO_MATCH_ID}
                    user={user}
                    messages={chatMessages}
                    onRequireAuth={() => setAuthModalOpen(true)}
                  />
                )}

                {activeSideTab === 'ask' && (
                  <AskMatchPanel matchId={DEMO_MATCH_ID} />
                )}
              </div>
            </aside>
          </div>
        )}
      </main>

      {authModalOpen && (
        <AuthModal
          onClose={() => setAuthModalOpen(false)}
          onLogin={login}
          onSignup={signup}
        />
      )}
    </div>
  );
}

export default App;
