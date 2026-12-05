import { useCallback, useEffect, useRef, useState } from 'react'
import './App.css'
import { ImageAnnotatorModal } from './ImageAnnotatorModal.jsx'
import { MathText } from './MathText.jsx'

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:3000').replace(/^\uFEFF/, '').trim().replace(/\/$/, '')

function serviceLabel(value) {
  if (value === 'ok' || value === 'configured') return 'Ready'
  if (value === 'not_configured') return 'Needs setup'
  if (value === 'unavailable') return 'Unavailable'
  return value || 'Checking'
}

function App() {
  const [theme, setTheme] = useState(() => {
    const savedTheme = window.localStorage.getItem('easy-math-theme')
    if (savedTheme === 'light' || savedTheme === 'dark') return savedTheme
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
  const [problem, setProblem] = useState('')
  const [images, setImages] = useState([])
  const [isDragging, setIsDragging] = useState(false)
  const [previewTarget, setPreviewTarget] = useState(null)
  const imagesRef = useRef([])
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const [pendingConfirmation, setPendingConfirmation] = useState(null)
  const [confirmedText, setConfirmedText] = useState('')
  const [health, setHealth] = useState(null)
  const [healthLoading, setHealthLoading] = useState(false)
  const [stageLabel, setStageLabel] = useState('')
  const [streamingPart1, setStreamingPart1] = useState(null)
  const [userName, setUserName] = useState(() => window.localStorage.getItem('easy-math-user') || 'friend')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyItems, setHistoryItems] = useState([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    window.localStorage.setItem('easy-math-theme', theme)
  }, [theme])

  useEffect(() => {
    imagesRef.current = images
  }, [images])

  useEffect(() => {
    return () => {
      for (const item of imagesRef.current) {
        URL.revokeObjectURL(item.url)
      }
    }
  }, [])

  const refreshHealth = useCallback(async () => {
    setHealthLoading(true)
    try {
      const response = await fetch(`${API_BASE}/api/health`)
      const data = await response.json()
      setHealth({ reachable: true, ...data })
    } catch {
      setHealth({ reachable: false })
    } finally {
      setHealthLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    fetch(`${API_BASE}/api/health`)
      .then((response) => response.json())
      .then((data) => {
        if (active) setHealth({ reachable: true, ...data })
      })
      .catch(() => {
        if (active) setHealth({ reachable: false })
      })
    return () => {
      active = false
    }
  }, [])

  const fetchHistory = useCallback(async () => {
    setHistoryLoading(true)
    setHistoryError('')
    try {
      const response = await fetch(`${API_BASE}/api/history?page=1&limit=15`)
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`)
      setHistoryItems(Array.isArray(data.items) ? data.items : [])
    } catch (err) {
      setHistoryError(err.message || 'Could not load history.')
    } finally {
      setHistoryLoading(false)
    }
  }, [])

  async function openHistoryItem(id) {
    setError('')
    try {
      const response = await fetch(`${API_BASE}/api/problems/${id}`)
      const data = await readResponse(response)
      setPendingConfirmation(null)
      setResult({
        problemId: data._id,
        saved: true,
        status: data.status,
        inputType: data.inputType,
        problem: data.normalizedProblem || data.originalInput,
        solution: data.solution,
        verification: data.solution?.verification,
        sources: data.solution?.verification?.webSearch?.sources || [],
        hasImage: Boolean(data.image),
        imageCount: Array.isArray(data.images) ? data.images.length : (data.image ? 1 : 0),
      })
      setHistoryOpen(false)
    } catch (err) {
      setHistoryError(err.message || 'Could not load saved problem.')
    }
  }

  async function removeHistoryItem(id) {
    setHistoryError('')
    try {
      const response = await fetch(`${API_BASE}/api/history/${id}`, { method: 'DELETE' })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw new Error(data.error || `Request failed (${response.status})`)
      }
      setHistoryItems((items) => items.filter((item) => item._id !== id))
      if (result?.problemId === id) setResult(null)
    } catch (err) {
      setHistoryError(err.message || 'Could not delete history entry.')
    }
  }

  async function readResponse(response) {
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`)
    return data
  }

  async function consumeSolveStream(response, { onFinal, onConfirm }) {
    const contentType = response.headers.get('content-type') || ''
    if (!contentType.includes('text/event-stream')) {
      const data = await readResponse(response)
      if (data.requiresConfirmation) onConfirm(data)
      else onFinal(data)
      return
    }

    if (!response.ok) {
      const data = await response.json().catch(() => ({}))
      throw new Error(data.error || `Request failed (${response.status})`)
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split('\n\n')
      buffer = blocks.pop() || ''

      for (const block of blocks) {
        const lines = block.split(/\r?\n/)
        let eventName = 'message'
        let dataLine = ''
        for (const line of lines) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim()
          else if (line.startsWith('data:')) dataLine += line.slice(5).trim()
        }
        if (!dataLine) continue
        const payload = JSON.parse(dataLine)
        if (eventName === 'stage') {
          setStageLabel(payload.label || '')
        } else if (eventName === 'normalized') {
          setStreamingPart1((prev) => ({ ...(prev || {}), problem: payload.problem, steps: prev?.steps || [] }))
        } else if (eventName === 'draft_part1') {
          setStreamingPart1((prev) => ({
            ...(prev || {}),
            problemId: payload.problemId,
            steps: payload.steps || [],
            recoveryStrategy: payload.recoveryStrategy,
          }))
        } else if (eventName === 'error') {
          throw new Error(payload.error || 'Solve stream failed.')
        } else if (eventName === 'final') {
          if (payload.requiresConfirmation) onConfirm(payload)
          else onFinal(payload)
        }
      }
    }
  }

  async function submitProblem(event) {
    event.preventDefault()
    setError('')
    setResult(null)
    setPendingConfirmation(null)
    setStreamingPart1(null)
    setStageLabel('Connecting...')
    setIsSubmitting(true)

    try {
      let response
      if (images.length > 0) {
        const form = new FormData()
        form.append('text', problem.trim())
        for (const item of images) {
          form.append('image', item.file)
        }
        response = await fetch(`${API_BASE}/api/problems/solve-stream`, { method: 'POST', body: form })
      } else {
        response = await fetch(`${API_BASE}/api/problems/solve-stream`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ problem: problem.trim() }),
        })
      }

      await consumeSolveStream(response, {
        onConfirm: (data) => {
          setPendingConfirmation(data)
          setConfirmedText(data.recognizedText || '')
        },
        onFinal: (data) => {
          setStreamingPart1(null)
          setResult(data)
          if (historyOpen) fetchHistory()
        },
      })
    } catch (requestError) {
      setError(requestError.message || 'Could not reach the backend.')
    } finally {
      setIsSubmitting(false)
      setStageLabel('')
    }
  }

  async function confirmTranscription(event) {
    event.preventDefault()
    if (!confirmedText.trim()) return
    setError('')
    setStreamingPart1(null)
    setStageLabel('Solving confirmed problem...')
    setIsSubmitting(true)
    try {
      const response = await fetch(`${API_BASE}/api/problems/solve-stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problem: confirmedText.trim(),
          ...(pendingConfirmation.problemId ? { problemId: pendingConfirmation.problemId } : {}),
        }),
      })
      await consumeSolveStream(response, {
        onConfirm: (data) => setPendingConfirmation(data),
        onFinal: (data) => {
          setStreamingPart1(null)
          setResult(data)
          setPendingConfirmation(null)
          if (historyOpen) fetchHistory()
        },
      })
    } catch (requestError) {
      setError(requestError.message || 'Could not confirm the image text.')
    } finally {
      setIsSubmitting(false)
      setStageLabel('')
    }
  }

  function startNewProblem() {
    setProblem('')
    for (const item of images) URL.revokeObjectURL(item.url)
    setImages([])
    setPreviewTarget(null)
    setResult(null)
    setPendingConfirmation(null)
    setConfirmedText('')
    setError('')
  }

  function addImageFiles(fileList) {
    const incoming = Array.from(fileList || []).filter(Boolean)
    if (!incoming.length) return
    setError('')

    const allowed = new Set(['image/png', 'image/jpeg', 'image/webp'])
    setImages((prev) => {
      const next = [...prev]
      for (const file of incoming) {
        if (next.length >= 3) {
          setError('You can attach up to 3 images per problem.')
          break
        }
        if (!allowed.has(file.type)) {
          setError('Only PNG, JPEG, or WebP images are supported.')
          continue
        }
        if (file.size > 5 * 1024 * 1024) {
          setError('Each image must be 5 MB or smaller.')
          continue
        }
        next.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          url: URL.createObjectURL(file),
        })
      }
      return next
    })
  }

  function chooseImages(event) {
    addImageFiles(event.target.files)
    event.target.value = ''
  }

  function removeImage(id) {
    setImages((prev) => {
      const target = prev.find((item) => item.id === id)
      if (target) URL.revokeObjectURL(target.url)
      return prev.filter((item) => item.id !== id)
    })
  }

  function handlePaste(event) {
    const items = Array.from(event.clipboardData?.items || [])
    const pastedFiles = items
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter(Boolean)
    if (pastedFiles.length > 0) {
      event.preventDefault()
      addImageFiles(pastedFiles)
    }
  }

  function handleDrop(event) {
    event.preventDefault()
    setIsDragging(false)
    if (event.dataTransfer?.files?.length) {
      addImageFiles(event.dataTransfer.files)
    }
  }

  function saveMarkedImage(id, blob) {
    setImages((prev) => prev.map((item) => {
      if (item.id !== id) return item
      const baseName = item.file.name.replace(/\.[^.]+$/, '')
      const annotatedFile = new File([blob], `${baseName}-marked.png`, { type: 'image/png' })
      URL.revokeObjectURL(item.url)
      return {
        ...item,
        file: annotatedFile,
        url: URL.createObjectURL(annotatedFile),
      }
    }))
    setPreviewTarget(null)
  }

  const services = health?.services
    ? Object.entries(health.services).filter(([name]) => name !== 'api')
    : []

  return (
    <div className="app-shell" data-theme={theme}>
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Easy Math home">
          <img className="brand-logo" src={theme === 'dark' ? '/easy-math-logo-dark.png' : '/easy-math-logo-light.png'} alt="Easy Math" />
          <span className="brand-tagline">Math by artificial mind</span>
        </a>
        <div className="connection-status">
          <span className={`status-dot ${health?.status === 'ok' ? 'is-ready' : health?.reachable ? 'is-warn' : ''}`} />
          <span>{health?.status === 'ok' ? 'All systems ready' : health?.reachable ? 'Setup needed' : 'API offline'}</span>
          <button className="text-button" type="button" onClick={refreshHealth} disabled={healthLoading}>
            {healthLoading ? 'Checking…' : 'Refresh'}
          </button>
          <button
            className="text-button"
            type="button"
            onClick={() => {
              const nextOpen = !historyOpen
              setHistoryOpen(nextOpen)
              if (nextOpen) fetchHistory()
            }}
            aria-expanded={historyOpen}
          >
            {historyOpen ? 'Close history' : 'History'}
          </button>
          <button
            className="theme-toggle"
            type="button"
            onClick={() => setTheme((currentTheme) => currentTheme === 'dark' ? 'light' : 'dark')}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          >
            <span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>
          </button>
        </div>
      </header>

      <main id="top" className="main-content">
        <section className="intro">
          <p className="eyebrow">Your math workspace</p>
          <h1>Let’s solve it,<br /><span>step by step.</span></h1>
          <p className="intro-copy">Type a problem, add a photo, or use both. Easy Math will read it, work through the solution, and check the result.</p>
        </section>

        {health?.reachable && health.status !== 'ok' && (
          <section className="system-card" aria-label="Service status">
            <div className="system-card-heading">
              <div>
                <strong>Backend is reachable</strong>
                <p>Some services still need to be configured before solving.</p>
              </div>
              <span className="status-pill warning">Setup needed</span>
            </div>
            <div className="service-list">
              {services.map(([name, value]) => (
                <div className="service-row" key={name}>
                  <span>{name === 'cloudModel' ? 'Cloud model' : name === 'mathSpecialist' ? 'Limite math specialist' : name === 'webSearch' ? 'Online verification' : 'MongoDB'}</span>
                  <span className={value === 'ok' || value === 'configured' ? 'service-ready' : 'service-missing'}>{serviceLabel(value)}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {!health?.reachable && health !== null && (
          <div className="notice error-notice" role="status">
            The API at <code>{API_BASE}</code> isn’t responding. Start the backend, then refresh this page.
          </div>
        )}

        {historyOpen && (
          <section className="history-card" aria-label="Problem history">
            <div className="history-header">
              <div>
                <p className="eyebrow">Saved locally</p>
                <h2>Recent Problems</h2>
              </div>
              <button className="text-button" type="button" onClick={fetchHistory} disabled={historyLoading}>
                {historyLoading ? 'Loading…' : 'Reload'}
              </button>
            </div>
            {historyError && <div className="notice error-notice">{historyError}</div>}
            {!historyLoading && !historyError && historyItems.length === 0 && (
              <p className="muted-copy">No saved problems yet.</p>
            )}
            {historyItems.length > 0 && (
              <ul className="history-list">
                {historyItems.map((item) => (
                  <li key={item._id} className="history-item">
                    <button type="button" className="history-open" onClick={() => openHistoryItem(item._id)}>
                      <span className="history-problem">{item.normalizedProblem || item.originalInput}</span>
                      <span className="history-meta">
                        {item.solution?.finalAnswer ? `Answer: ${item.solution.finalAnswer.slice(0, 60)}` : item.status}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="text-button history-delete"
                      onClick={() => removeHistoryItem(item._id)}
                      aria-label="Delete saved problem"
                    >
                      Delete
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section
          className="solver-card"
          onPaste={handlePaste}
          onDragOver={(event) => {
            event.preventDefault()
            setIsDragging(true)
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setIsDragging(false)
            }
          }}
          onDrop={handleDrop}
        >
          <form onSubmit={submitProblem}>
            <label className="field-label" htmlFor="problem-input">What would you like to solve?</label>
            <textarea
              id="problem-input"
              value={problem}
              onChange={(event) => setProblem(event.target.value)}
              placeholder="For example: Find the volume when y = e^(−x²) is rotated around the x-axis from −1 to 1. (You can also paste screenshots with Ctrl+V)"
              rows={5}
              maxLength={4000}
            />
            <div className="input-footer">
              <span>{problem.length}/4,000 characters</span>
              <span>Text, up to 3 images, or both · Ctrl+V paste supported</span>
            </div>

            <div className={`upload-box ${images.length > 0 ? 'has-image' : ''} ${isDragging ? 'is-dragging' : ''}`}>
              {images.length > 0 ? (
                <div className="multi-image-wrap">
                  <div className="image-grid">
                    {images.map((item, idx) => (
                      <div key={item.id} className="image-thumb-card">
                        <img src={item.url} alt={`Selected math problem ${idx + 1}`} />
                        <div className="image-thumb-info">
                          <strong>{item.file.name}</strong>
                          <span>{(item.file.size / 1024).toFixed(0)} KB</span>
                          <div className="image-thumb-actions">
                            <button
                              className="text-button"
                              type="button"
                              onClick={() => setPreviewTarget({ id: item.id, src: item.url, title: item.file.name, editable: true })}
                            >
                              Preview / Mark
                            </button>
                            <button
                              className="text-button remove-image"
                              type="button"
                              onClick={() => removeImage(item.id)}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                  {images.length < 3 && (
                    <div className="add-more-row">
                      <span>{images.length}/3 images attached · Drag & drop or paste more</span>
                      <label className="secondary-button upload-button" htmlFor="image-input">Add image ({3 - images.length} left)</label>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <span className="upload-icon" aria-hidden="true">＋</span>
                  <div className="upload-text">
                    <strong>Drag & drop, paste (Ctrl+V), or choose up to 3 photos</strong>
                    <span>PNG, JPG, or WebP · up to 5 MB each · includes Marker tool</span>
                  </div>
                  <label className="secondary-button upload-button" htmlFor="image-input">Choose images</label>
                </>
              )}
              <input id="image-input" className="visually-hidden" type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={chooseImages} />
            </div>

            {error && <div className="notice error-notice" role="alert">{error}</div>}

            <div className="form-actions">
              <button className="primary-button" type="submit" disabled={isSubmitting || (!problem.trim() && images.length === 0)}>
                {isSubmitting ? <><span className="spinner" /> {stageLabel || 'Working through it…'}</> : 'Solve problem'}
                {!isSubmitting && <span aria-hidden="true">→</span>}
              </button>
              <input
                className="name-pill"
                type="text"
                value={userName}
                onChange={(e) => {
                  setUserName(e.target.value)
                  window.localStorage.setItem('easy-math-user', e.target.value)
                }}
                aria-label="Your name"
                placeholder="Your name"
                maxLength={24}
              />
              {(result || pendingConfirmation) && <button className="secondary-button" type="button" onClick={startNewProblem}>New problem</button>}
            </div>
          </form>
        </section>

        {pendingConfirmation && (
          <section className="confirmation-card" aria-labelledby="confirm-title">
            <div className="result-heading">
              <span className="result-icon warning-icon" aria-hidden="true">?</span>
              <div>
                <p className="eyebrow">Please check the transcription</p>
                <h2 id="confirm-title">A symbol may be unclear</h2>
              </div>
            </div>
            <p className="muted-copy">The cloud reader is {Math.round((pendingConfirmation.confidence || 0) * 100)}% confident. Correct the text below, then we’ll solve it and compare it with the saved image again.</p>
            {pendingConfirmation.notes && <p className="review-note">{pendingConfirmation.notes}</p>}
            <form onSubmit={confirmTranscription}>
              <label className="field-label" htmlFor="confirmed-text">Confirm or edit the problem text</label>
              <textarea id="confirmed-text" value={confirmedText} onChange={(event) => setConfirmedText(event.target.value)} rows={4} maxLength={4000} />
              <button className="primary-button" type="submit" disabled={isSubmitting || !confirmedText.trim()}>
                {isSubmitting ? 'Checking…' : 'Confirm and solve'} <span aria-hidden="true">→</span>
              </button>
            </form>
          </section>
        )}

        {streamingPart1 && !result && (
          <StreamingDraftCard draft={streamingPart1} userName={userName || 'friend'} />
        )}

        {result && <SolutionResult result={result} apiBase={API_BASE} onPreview={(src, title) => setPreviewTarget({ src, title, editable: false })} />}

        {previewTarget && (
          <ImageAnnotatorModal
            src={previewTarget.src}
            title={previewTarget.title}
            editable={previewTarget.editable}
            onSave={(blob) => saveMarkedImage(previewTarget.id, blob)}
            onClose={() => setPreviewTarget(null)}
          />
        )}

        <footer className="page-footer">
          <span>Easy Math</span>
          <span>Review each result carefully. Verification details and sources appear with the solution.</span>
        </footer>
      </main>
    </div>
  )
}

function StreamingDraftCard({ draft, userName }) {
  const steps = Array.isArray(draft.steps) ? draft.steps : []
  const [visibleCount, setVisibleCount] = useState(0)

  useEffect(() => {
    if (visibleCount >= steps.length) return undefined
    const timer = setTimeout(() => setVisibleCount((c) => c + 1), 180)
    return () => clearTimeout(timer)
  }, [visibleCount, steps.length])

  const finishedPart1 = visibleCount >= steps.length

  return (
    <section className="solution-card" aria-live="polite">
      <div className="result-heading">
        <span className="result-icon warning-icon" aria-hidden="true">…</span>
        <div>
          <p className="eyebrow">DraftCheckpoint Part 1</p>
          <h2>Step-by-Step Solution (In Progress)</h2>
        </div>
      </div>

      {draft.problem && (
        <div className="problem-summary">
          <span className="field-label">Problem</span>
          <p><MathText text={draft.problem} /></p>
        </div>
      )}

      {steps.length > 0 && (
        <ol className="steps-list">
          {steps.slice(0, visibleCount).map((step, index) => (
            <li key={`${index}-${step}`} className="step-fade-in">
              <span className="step-number">{index + 1}</span>
              <p><MathText text={step} /></p>
            </li>
          ))}
        </ol>
      )}

      {finishedPart1 && (
        <div className="standby-tag" role="status">
          <span className="standby-icon" aria-hidden="true">✓</span>
          <span>Verifying next steps, please standby {userName}…</span>
        </div>
      )}
    </section>
  )
}

function SolutionResult({ result, apiBase, onPreview }) {
  const solution = result.solution || {}
  const verification = result.verification || {}
  const sources = result.sources || verification.webSearch?.sources || []
  const mathStatus = verification.status || 'not_run'
  const cloudStatus = verification.cloudReview?.status || 'needs_review'
  const steps = Array.isArray(solution.steps) ? solution.steps : []
  const [visibleSteps, setVisibleSteps] = useState(0)
  const [copiedKey, setCopiedKey] = useState('')
  const savedImageCount = result.imageCount ?? (result.hasImage || (result.inputType && result.inputType !== 'text') ? 1 : 0)

  useEffect(() => {
    if (visibleSteps >= steps.length) return undefined
    const timer = setTimeout(() => setVisibleSteps((c) => c + 1), 160)
    return () => clearTimeout(timer)
  }, [visibleSteps, steps.length])

  function copyText(key, text) {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(''), 1200)
    }).catch(() => {})
  }

  const allStepsShown = visibleSteps >= steps.length

  return (
    <section className="solution-card" aria-labelledby="solution-title">
      <div className="result-heading">
        <span className="result-icon" aria-hidden="true">✓</span>
        <div>
          <p className="eyebrow">{result.saved ? 'Saved to your history' : 'Solution ready'}</p>
          <h2 id="solution-title">Step-by-Step Solution</h2>
        </div>
        {result.problemId && savedImageCount > 0 && (
          <div className="saved-images-links">
            {Array.from({ length: savedImageCount }, (_, idx) => (
              <button
                key={idx}
                type="button"
                className="text-button"
                onClick={() => onPreview(`${apiBase}/api/problems/${result.problemId}/image?index=${idx}`, `Saved image ${idx + 1}`)}
              >
                {savedImageCount > 1 ? `Preview image ${idx + 1}` : 'Preview saved image'}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="problem-summary">
        <span className="field-label">Problem</span>
        <p><MathText text={result.problem} /></p>
      </div>

      {solution.method && <p className="method-label">{solution.method}</p>}
      {steps.length > 0 ? (
        <ol className="steps-list">
          {steps.slice(0, visibleSteps).map((step, index) => (
            <li key={`${index}-${step}`} className="step-fade-in">
              <span className="step-number">{index + 1}</span>
              <p><MathText text={step} /></p>
              <button
                type="button"
                className="text-button copy-chip"
                onClick={() => copyText(`step-${index}`, step)}
                title="Copy step"
              >
                {copiedKey === `step-${index}` ? 'Copied' : 'Copy'}
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="solution-text"><MathText text={solution.finalAnswer || 'The model did not return a formatted solution.'} /></p>
      )}

      {allStepsShown && solution.finalAnswer && (
        <div className="answer-box step-fade-in">
          <div className="answer-header">
            <span className="field-label">Final answer</span>
            <button
              type="button"
              className="text-button copy-chip"
              onClick={() => copyText('final', solution.finalAnswer)}
            >
              {copiedKey === 'final' ? 'Copied' : 'Copy answer'}
            </button>
          </div>
          <p><MathText text={solution.finalAnswer} displayMath /></p>
        </div>
      )}

      {Array.isArray(solution.assumptions) && solution.assumptions.length > 0 && (
        <div className="assumptions-block">
          <span className="field-label">Assumptions</span>
          <ul>{solution.assumptions.map((assumption, index) => <li key={`${index}-${assumption}`}><MathText text={assumption} /></li>)}</ul>
        </div>
      )}

      <div className="verification-panel">
        <div className="verification-title">
          <span className="check-ring" aria-hidden="true">✓</span>
          <div><strong>Verification</strong><span>Different checks are shown separately</span></div>
        </div>
        <div className="verification-grid">
          <VerificationItem title="Math check" value={mathStatus} detail={verification.reason} />
          <VerificationItem title="Cloud review" value={cloudStatus} detail={verification.cloudReview?.notes} />
          <VerificationItem title="Online search" value={verification.webSearch?.status || 'not_run'} detail={verification.webSearch?.query} />
        </div>
      </div>

      {sources.length > 0 && (
        <div className="sources-block">
          <span className="field-label">Sources used for the online check</span>
          <ul>
            {sources.map((source, index) => (
              <li key={`${source.url}-${index}`}>
                <a href={source.url} target="_blank" rel="noreferrer">{source.title || source.url}</a>
                {source.snippet && <p>{source.snippet}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function VerificationItem({ title, value, detail }) {
  return (
    <div className="verification-item">
      <span className="field-label">{title}</span>
      <strong className={`verification-value ${value === 'verified' || value === 'searched' ? 'positive' : 'caution'}`}>{value.replaceAll('_', ' ')}</strong>
      {detail && <p>{detail}</p>}
    </div>
  )
}

export default App
