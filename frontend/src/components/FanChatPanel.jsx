import { useEffect, useRef, useState } from 'react';
import { sendChatMessage } from '../api/client.js';

const formatTime = (iso) => {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

export function FanChatPanel({ matchId, user, messages, onRequireAuth }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState(null);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  const handleSend = async (e) => {
    e.preventDefault();
    setNotice(null);

    if (!user) {
      onRequireAuth();
      return;
    }

    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    try {
      const res = await sendChatMessage(matchId, trimmed);
      if (res.status === 422) {
        setNotice({
          type: 'warn',
          text: `Blocked by moderation (HTTP 422): ${
            res.data?.reason || res.data?.message || 'Message violates community guidelines.'
          }`,
        });
        return;
      }

      if (res.status === 429) {
        const wait = res.retryAfter || res.data?.retryAfterSeconds || 'a few';
        setNotice({
          type: 'warn',
          text: `Slow down (HTTP 429): Rate limit reached. Retry in ${wait}s.`,
        });
        return;
      }

      if (!res.ok) {
        setNotice({
          type: 'error',
          text: res.data?.message || 'Failed to send message.',
        });
        return;
      }

      setText('');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="panel-section chat-panel">
      <div className="panel-header">
        <h3>Live Fan Chat</h3>
        <span className="meta-chip">AI Moderated</span>
      </div>

      <div className="chat-stream">
        {messages.length === 0 ? (
          <div className="empty-state">
            <p>No messages yet. Start the match banter!</p>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className="chat-msg">
              <div className="chat-msg-head">
                <span className="chat-author">
                  {msg.userName}
                  {msg.userRole === 'admin' && <span className="role-tag">ADMIN</span>}
                </span>
                <span className="chat-time">{formatTime(msg.createdAt)}</span>
              </div>
              <p className="chat-text">{msg.text}</p>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      {notice && (
        <p className={`alert ${notice.type === 'warn' ? 'alert-warn' : 'alert-error'}`}>
          {notice.text}
        </p>
      )}

      <form onSubmit={handleSend} className="chat-form">
        <div className="chat-input-wrap">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={400}
            placeholder={user ? 'Cheer, react, discuss the over...' : 'Sign in to join chat'}
            disabled={sending}
          />
          <button type="submit" className="btn-primary btn-sm" disabled={sending || (user && !text.trim())}>
            {user ? (sending ? '...' : 'Send') : 'Sign In'}
          </button>
        </div>
        <span className="char-count">{text.length}/400 · Max 5 msgs / 10s</span>
      </form>
    </div>
  );
}
