import { useCallback, useEffect, useState } from 'react'
import { MathText } from './MathText'

export function AdminPanel({ apiBase, token }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedEntry, setSelectedEntry] = useState(null)

  useEffect(() => {
    if (!selectedEntry) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setSelectedEntry(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedEntry])

  const loadOverview = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await fetch(`${apiBase}/api/admin/overview`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error || 'Failed to load admin overview.')
      setData(payload)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [apiBase, token])

  useEffect(() => {
    let active = true
    fetch(`${apiBase}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => res.json().then((payload) => ({ ok: res.ok, payload })))
      .then(({ ok, payload }) => {
        if (!active) return
        if (!ok) throw new Error(payload.error || 'Failed to load admin overview.')
        setData(payload)
      })
      .catch((err) => {
        if (active) setError(err.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [apiBase, token])

  return (
    <section className="solution-card" aria-label="Admin Overview">
      <div className="popover-head" style={{ marginBottom: '14px' }}>
        <div>
          <p className="eyebrow">Master Admin</p>
          <h2 style={{ margin: 0 }}>All Users & Solved Problems</h2>
        </div>
        <button type="button" className="secondary-button" onClick={loadOverview} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {error && <div className="notice error-notice">{error}</div>}

      {data && (
        <>
          <div className="admin-stats-row">
            <div className="admin-stat-box">
              <span className="field-label">Total Accounts</span>
              <strong>{data.totalUsers}</strong>
            </div>
            <div className="admin-stat-box">
              <span className="field-label">Total Problems Solved</span>
              <strong>{data.totalProblems}</strong>
            </div>
          </div>

          <div className="admin-users-list">
            {data.users.map((u) => (
              <div key={u._id} className="admin-user-card">
                <div className="admin-user-head">
                  <div>
                    <strong>{u.name}</strong>
                    <span className="admin-user-email">{u.email}</span>
                  </div>
                  <span className="mode-badge">{u.role === 'guest' ? `Guest (${u.guestCode || u.name})` : 'Gmail User'} · {u.problems.length} solved</span>
                </div>
                {u.problems.length > 0 ? (
                  <ul className="admin-prob-list">
                    {u.problems.map((p) => (
                      <li key={p._id} onClick={() => setSelectedEntry({ user: u, problem: p })}>
                        <div className="admin-prob-main">
                          <span className="admin-prob-q">{p.problem}</span>
                          {p.finalAnswer && <span className="admin-prob-a">→ {p.finalAnswer}</span>}
                        </div>
                        <button
                          type="button"
                          className="secondary-button admin-prob-view-btn"
                          onClick={(event) => {
                            event.stopPropagation()
                            setSelectedEntry({ user: u, problem: p })
                          }}
                        >
                          View
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted-copy">No problems solved yet.</p>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {selectedEntry && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Solved Problem Details"
          onClick={() => setSelectedEntry(null)}
        >
          <div className="modal-card admin-modal-card" onClick={(event) => event.stopPropagation()}>
            <div className="popover-head">
              <div>
                <p className="eyebrow" style={{ marginBottom: '2px' }}>
                  {selectedEntry.user.name} · {selectedEntry.user.email}
                </p>
                <h3 style={{ margin: 0 }}>Stored Solution Record</h3>
              </div>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setSelectedEntry(null)}
                aria-label="Close popup"
              >
                ✕ Close
              </button>
            </div>

            <div className="admin-modal-meta">
              <span className="mode-badge">{selectedEntry.problem.inputType || 'text'}</span>
              {selectedEntry.problem.status && <span className="mode-badge">{selectedEntry.problem.status}</span>}
              {selectedEntry.problem.method && <span className="mode-badge">{selectedEntry.problem.method}</span>}
              {selectedEntry.problem.createdAt && (
                <span className="muted-copy" style={{ marginLeft: 'auto', fontSize: '11.5px' }}>
                  {new Date(selectedEntry.problem.createdAt).toLocaleString()}
                </span>
              )}
            </div>

            <div className="admin-modal-body">
              <div className="admin-modal-section">
                <span className="field-label">Problem</span>
                <div className="admin-modal-box">
                  <MathText text={selectedEntry.problem.problem || selectedEntry.problem.originalInput} />
                </div>
              </div>

              {Array.isArray(selectedEntry.problem.steps) && selectedEntry.problem.steps.length > 0 && (
                <div className="admin-modal-section">
                  <span className="field-label">Steps ({selectedEntry.problem.steps.length})</span>
                  <ol className="admin-modal-steps">
                    {selectedEntry.problem.steps.map((step, idx) => (
                      <li key={idx}>
                        <MathText text={step} />
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              <div className="admin-modal-section">
                <span className="field-label">Final Answer</span>
                <div className="admin-modal-answer">
                  {selectedEntry.problem.finalAnswer ? (
                    <MathText text={selectedEntry.problem.finalAnswer} displayMath />
                  ) : (
                    <span className="muted-copy">No final answer stored.</span>
                  )}
                </div>
              </div>

              {selectedEntry.problem.verification && (
                <div className="admin-modal-section">
                  <span className="field-label">Verification & Metadata</span>
                  <div className="admin-modal-meta">
                    <span className="mode-badge">
                      Verify: {selectedEntry.problem.verification.status || 'not_run'}
                    </span>
                    {selectedEntry.problem.verification.cloudReview?.status && (
                      <span className="mode-badge">
                        Review: {selectedEntry.problem.verification.cloudReview.status}
                      </span>
                    )}
                    {selectedEntry.problem.model && (
                      <span className="mode-badge">{selectedEntry.problem.model}</span>
                    )}
                  </div>
                </div>
              )}

              <p className="muted-copy" style={{ margin: 0, fontSize: '11px' }}>
                MongoDB ID: {selectedEntry.problem._id}
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
