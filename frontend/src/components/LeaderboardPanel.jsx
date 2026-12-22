export function LeaderboardPanel({ leaderboard }) {
  return (
    <div className="panel-section">
      <div className="panel-header">
        <h3>Leaderboard</h3>
        <span className="meta-chip">{leaderboard.length} players</span>
      </div>

      {leaderboard.length === 0 ? (
        <div className="empty-state">
          <p>No scores on the board yet. Make an over prediction to claim #1!</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="lb-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Fan</th>
                <th>Pts</th>
                <th>Exact</th>
                <th>Wkt</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.map((entry) => (
                <tr key={entry.id} className={entry.rank === 1 ? 'lb-top' : ''}>
                  <td className="rank-cell">{entry.rank}</td>
                  <td className="fan-cell">{entry.userName}</td>
                  <td className="pts-cell">{entry.totalPoints}</td>
                  <td>{entry.exactHits}</td>
                  <td>{entry.wicketHits}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
