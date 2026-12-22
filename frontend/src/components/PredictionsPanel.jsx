import { useCallback, useEffect, useState } from 'react';
import { fetchMyPredictions, submitPrediction } from '../api/client.js';

const BUCKETS = [
  { value: '0-5', label: '0–5 runs' },
  { value: '6-10', label: '6–10 runs' },
  { value: '11+', label: '11+ runs' },
];

export function PredictionsPanel({
  matchId,
  match,
  user,
  openPrediction,
  onRequireAuth,
  onSubmitted,
}) {
  const [bucket, setBucket] = useState('6-10');
  const [myPredictions, setMyPredictions] = useState([]);
  const [loadingMine, setLoadingMine] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const loadMine = useCallback(async () => {
    if (!user) {
      setMyPredictions([]);
      return;
    }
    setLoadingMine(true);
    try {
      const res = await fetchMyPredictions(matchId);
      if (res.ok && Array.isArray(res.data?.predictions)) {
        setMyPredictions(res.data.predictions);
      }
    } finally {
      setLoadingMine(false);
    }
  }, [matchId, user]);

  useEffect(() => {
    loadMine();
  }, [loadMine, match?.cycle, openPrediction?.openOver]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFeedback(null);

    if (!user) {
      onRequireAuth();
      return;
    }

    if (openPrediction.openOver === null) {
      setFeedback({ type: 'error', text: 'No open over is currently accepting predictions.' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitPrediction(matchId, {
        innings: openPrediction.openInningsNumber,
        over: openPrediction.openOver,
        bucket,
      });

      if (!res.ok) {
        setFeedback({
          type: 'error',
          text: res.data?.message || 'Could not submit prediction.',
        });
        return;
      }

      setFeedback({
        type: 'success',
        text: `Locked in: Over ${openPrediction.openOver + 1} — ${bucket} runs.`,
      });
      await loadMine();
      if (onSubmitted) onSubmitted();
    } finally {
      setSubmitting(false);
    }
  };

  const openOver = openPrediction?.openOver;
  const alreadyPredictedOpen =
    user &&
    openOver !== null &&
    myPredictions.some(
      (p) =>
        (p.innings ?? p.inningsNumber) === openPrediction.openInningsNumber &&
        p.over === openOver
    );

  return (
    <div className="panel-section">
      <div className="panel-header">
        <h3>Predict Next Over</h3>
        {openOver !== null ? (
          <span className="meta-chip open-chip">
            Inn {openPrediction.openInningsNumber} · Over {openOver + 1} Open
          </span>
        ) : (
          <span className="meta-chip locked-chip">All Overs Locked</span>
        )}
      </div>

      <p className="muted-sm">
        Pick the runs bucket for the next over. Locks when ball 1 is bowled. Right bucket ={' '}
        <strong>10 pts</strong>, adjacent bucket = <strong>3 pts</strong>.
      </p>

      <form onSubmit={handleSubmit} className="pred-form">
        <div className="bucket-grid" role="radiogroup" aria-label="Runs bucket prediction">
          {BUCKETS.map((item) => (
            <button
              key={item.value}
              type="button"
              role="radio"
              aria-checked={bucket === item.value}
              className={bucket === item.value ? 'bucket-btn active' : 'bucket-btn'}
              onClick={() => setBucket(item.value)}
              disabled={openOver === null || alreadyPredictedOpen || submitting}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="submit"
          className="btn-primary"
          disabled={openOver === null || alreadyPredictedOpen || submitting}
        >
          {!user
            ? 'Sign In to Predict'
            : alreadyPredictedOpen
              ? `Predicted for Over ${openOver + 1}`
              : submitting
                ? 'Submitting...'
                : `Lock ${bucket} Prediction`}
        </button>
      </form>

      {feedback && (
        <p
          role="status"
          aria-live="polite"
          className={`alert ${feedback.type === 'error' ? 'alert-error' : 'alert-success'}`}
        >
          {feedback.text}
        </p>
      )}

      <div className="sub-section">
        <h4>Your Predictions</h4>
        {!user ? (
          <p className="muted-sm">Sign in to track your predictions and points.</p>
        ) : loadingMine ? (
          <p className="muted-sm" role="status">Loading your predictions...</p>
        ) : myPredictions.length === 0 ? (
          <p className="muted-sm">No predictions placed in this cycle yet.</p>
        ) : (
          <ul className="mini-list">
            {myPredictions.map((p) => (
              <li key={p.id} className="mini-item">
                <div>
                  <strong>
                    Inn {p.innings ?? p.inningsNumber} · Over {p.over + 1}
                  </strong>
                  <span className="muted-sm"> Pick: {p.bucket}</span>
                </div>
                {p.status === 'scored' ? (
                  <span className="score-pill">
                    +{p.pointsAwarded} pts (Actual: {p.actualRuns}r · {p.actualBucket})
                  </span>
                ) : (
                  <span className="meta-chip">Pending</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
