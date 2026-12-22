const getBallBadge = (ball) => {
  if (ball.isWicket) return { label: 'W', cls: 'pill-wicket' };
  if (ball.extraType === 'wide') return { label: `${ball.extraRuns}wd`, cls: 'pill-extra' };
  if (ball.extraType === 'no_ball') return { label: `${ball.totalRuns}nb`, cls: 'pill-extra' };
  if (ball.extraType === 'bye') return { label: `${ball.extraRuns}b`, cls: 'pill-extra' };
  if (ball.extraType === 'leg_bye') return { label: `${ball.extraRuns}lb`, cls: 'pill-extra' };
  if (ball.runsBat === 6) return { label: '6', cls: 'pill-six' };
  if (ball.runsBat === 4) return { label: '4', cls: 'pill-four' };
  if (ball.totalRuns === 0) return { label: '•', cls: 'pill-dot' };
  return { label: String(ball.runsBat), cls: 'pill-run' };
};

export function Scoreboard({ match, innings, balls }) {
  if (!match) return null;

  const currentInnings =
    innings.find((i) => i.inningsNumber === match.currentInningsNumber) ||
    innings[innings.length - 1];
  const firstInnings = innings.find((i) => i.inningsNumber === 1);
  const secondInnings = innings.find((i) => i.inningsNumber === 2);

  const recent = balls.slice(-10);

  const statusLabel =
    match.status === 'live'
      ? 'LIVE'
      : match.status === 'innings_break'
        ? 'INNINGS BREAK'
        : match.status === 'completed'
          ? 'COMPLETED'
          : 'SCHEDULED';

  return (
    <section className="card scoreboard-card" aria-label="Live scoreboard" aria-live="polite">
      <div className="score-meta-row">
        <div className="meta-badges">
          <span className={`match-status status-${match.status}`}>{statusLabel}</span>
          <span className="meta-chip">{match.format} · {match.oversLimit} overs</span>
          {match.cycle > 1 && <span className="meta-chip">Cycle #{match.cycle}</span>}
        </div>
        {match.venue && <span className="venue-text">{match.venue}</span>}
      </div>

      <h2 className="match-title">{match.title}</h2>

      <div className="innings-grid">
        {currentInnings ? (
          <div className="score-hero">
            <div className="team-label">
              {currentInnings.battingTeam}
              <span className="innings-tag">Innings {currentInnings.inningsNumber}</span>
            </div>
            <div className="score-figure">
              {currentInnings.runs}/{currentInnings.wickets}
              <span className="overs-figure">({currentInnings.overs} ov)</span>
            </div>
            <div className="score-rates">
              <span>CRR: <strong>{currentInnings.runRate}</strong></span>
              {currentInnings.target !== null && currentInnings.target !== undefined && (
                <>
                  <span>Target: <strong>{currentInnings.target}</strong></span>
                  <span>
                    Need <strong>{currentInnings.runsNeeded}</strong> in{' '}
                    <strong>{currentInnings.ballsRemaining}</strong> balls
                  </span>
                  {currentInnings.requiredRunRate !== null && (
                    <span>RRR: <strong>{currentInnings.requiredRunRate}</strong></span>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <p className="muted">Waiting for first innings to start...</p>
        )}

        {secondInnings && firstInnings && (
          <div className="prev-innings-box">
            <span className="muted-label">1st Innings</span>
            <strong>{firstInnings.battingTeam}</strong>
            <span>
              {firstInnings.runs}/{firstInnings.wickets} ({firstInnings.overs})
            </span>
          </div>
        )}
      </div>

      {currentInnings && (
        <div className="stat-chips">
          <div className="stat-chip">
            <span>4s</span>
            <strong>{currentInnings.fours}</strong>
          </div>
          <div className="stat-chip">
            <span>6s</span>
            <strong>{currentInnings.sixes}</strong>
          </div>
          <div className="stat-chip">
            <span>Dots</span>
            <strong>{currentInnings.dots}</strong>
          </div>
          <div className="stat-chip">
            <span>Extras</span>
            <strong>{currentInnings.extras?.total ?? 0}</strong>
          </div>
          <div className="stat-chip">
            <span>Seq</span>
            <strong>#{match.lastSeq}</strong>
          </div>
        </div>
      )}

      {match.result ? (
        <div className="result-banner">{match.result}</div>
      ) : (
        match.toss?.winner && (
          <div className="toss-note">
            Toss: {match.toss.winner} opted to {match.toss.decision}.
          </div>
        )
      )}

      <div className="recent-strip">
        <span className="muted-label">Recent Balls</span>
        {recent.length === 0 ? (
          <span className="muted-sm">No deliveries bowled yet.</span>
        ) : (
          <div className="ball-pills">
            {recent.map((ball) => {
              const badge = getBallBadge(ball);
              return (
                <span
                  key={ball.seq}
                  className={`ball-pill ${badge.cls}`}
                  title={`Over ${ball.displayOver} (seq #${ball.seq})`}
                >
                  {badge.label}
                </span>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
