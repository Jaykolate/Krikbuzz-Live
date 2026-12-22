const getOutcomeClass = (ball) => {
  if (ball.isWicket) return 'outcome-wicket';
  if (ball.runsBat === 6) return 'outcome-six';
  if (ball.runsBat === 4) return 'outcome-four';
  if (!ball.isLegal) return 'outcome-extra';
  if (ball.totalRuns === 0) return 'outcome-dot';
  return 'outcome-run';
};

const getOutcomeLabel = (ball) => {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return `${ball.extraRuns}wd`;
  if (ball.extraType === 'no_ball') return `${ball.totalRuns}nb`;
  if (ball.extraType === 'bye') return `${ball.extraRuns}b`;
  if (ball.extraType === 'leg_bye') return `${ball.extraRuns}lb`;
  if (ball.totalRuns === 0) return '0';
  return String(ball.runsBat);
};

export function CommentaryFeed({ balls }) {
  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <section className="card commentary-card">
      <div className="card-header">
        <h2>Ball-by-Ball Commentary</h2>
        <span className="meta-chip">{ordered.length} balls</span>
      </div>

      {ordered.length === 0 ? (
        <div className="empty-state">
          <p>Waiting for the next delivery from the live simulator...</p>
        </div>
      ) : (
        <ul className="comm-list" aria-live="polite" aria-label="Ball by ball commentary">
          {ordered.map((ball) => (
            <li key={ball.seq} className="comm-item">
              <div className="comm-left">
                <span className="comm-over">{ball.displayOver}</span>
                <span className={`comm-badge ${getOutcomeClass(ball)}`}>
                  {getOutcomeLabel(ball)}
                </span>
              </div>
              <div className="comm-body">
                <div className="comm-title">
                  <span>
                    <strong>{ball.bowler}</strong> to <strong>{ball.batter}</strong>
                  </span>
                  <span className="comm-seq">seq #{ball.seq}</span>
                </div>
                {ball.commentary ? (
                  <p className="comm-text">{ball.commentary}</p>
                ) : (
                  <p className="comm-pending">Generating AI commentary...</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
