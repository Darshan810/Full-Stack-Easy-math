import { useCallback, useEffect, useRef, useState } from 'react'
import './App.css'
import { AdminPanel } from './AdminPanel.jsx'
import { ImageAnnotatorModal } from './ImageAnnotatorModal.jsx'
import { LoginPage } from './LoginPage.jsx'
import { MathText } from './MathText.jsx'

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:3000')
  .replace(/^\uFEFF/, '')
  .trim()
  .replace(/\/$/, '')

const SAMPLE_PROBLEMS = [
  { label: 'Quadratic Equation', text: 'Solve for x: 2x^2 - 7x + 3 = 0' },
  { label: 'Definite Integral', text: 'Evaluate the definite integral: \\int_{0}^{1} x^2 dx' },
  { label: 'System of Equations', text: 'Solve the system: 2p + d = 450, p + 2d = 500, 3p + 3d = 850' },
  { label: 'Collatz Conjecture', text: 'Explain whether the Collatz Conjecture has been proven for all positive integers.' },
]

const PIPELINE_STAGES = [
  { id: 'normalizing', label: 'Reading & normalizing' },
  { id: 'solving', label: 'Solving step by step' },
  { id: 'verifying', label: 'Checking math' },
  { id: 'reviewing', label: 'Reviewing' },
]

function serviceLabel(value) {
  if (value === 'ok' || value === 'configured' || value === 'optional') return 'Ready'
  if (value === 'not_configured') return 'Needs setup'
  if (value === 'unavailable') return 'Unavailable'
  return value || 'Checking'
}

function relativeTime(dateStr) {
  if (!dateStr) return 'Saved'
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000))
  if (diffSec < 60) return 'Just now'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} min ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} hr ago`
  return `${Math.floor(diffSec / 86400)}d ago`
}

function App() {
  const [theme, setTheme] = useState(() => {
    const savedTheme = window.localStorage.getItem('easy-math-theme')
    if (savedTheme === 'light' || savedTheme === 'dark') return savedTheme
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
  const [authToken, setAuthToken] = useState(() => window.localStorage.getItem('easy-math-token') || '')
  const [authUser, setAuthUser] = useState(() => {
    try {
      const raw = window.localStorage.getItem('easy-math-user-obj')
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  })
  const [activeNav, setActiveNav] = useState('home')
  const [resultTab, setResultTab] = useState('solution')
  const [statusPopoverOpen, setStatusPopoverOpen] = useState(false)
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
  const [activeStage, setActiveStage] = useState('')
  const [stageLabel, setStageLabel] = useState('')
  const [streamingPart1, setStreamingPart1] = useState(null)
  const [userName, setUserName] = useState(() => authUser?.name || window.localStorage.getItem('easy-math-user') || 'friend')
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

  const authHeaders = useCallback((extra = {}) => {
    return authToken ? { ...extra, Authorization: `Bearer ${authToken}` } : extra
  }, [authToken])

  function handleAuthSuccess({ token, user }) {
    window.localStorage.setItem('easy-math-token', token)
    window.localStorage.setItem('easy-math-user-obj', JSON.stringify(user))
    window.localStorage.setItem('easy-math-user', user.name)
    setAuthToken(token)
    setAuthUser(user)
    setUserName(user.name)
    setActiveNav(user.role === 'admin' ? 'admin' : 'home')
    setResult(null)
    setHistoryItems([])
  }

  function handleLogout() {
    window.localStorage.removeItem('easy-math-token')
    window.localStorage.removeItem('easy-math-user-obj')
    setAuthToken('')
    setAuthUser(null)
    setResult(null)
    setHistoryItems([])
    setActiveNav('home')
  }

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

  const fetchHistory = useCallback(async () => {
    if (!authToken) return
    setHistoryLoading(true)
    setHistoryError('')
    try {
      const response = await fetch(`${API_BASE}/api/history?page=1&limit=12`, {
        headers: authHeaders(),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`)
      setHistoryItems(Array.isArray(data.items) ? data.items : [])
    } catch (err) {
      setHistoryError(err.message || 'Could not load history.')
    } finally {
      setHistoryLoading(false)
    }
  }, [authToken, authHeaders])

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
    if (authToken) {
      fetch(`${API_BASE}/api/history?page=1&limit=12`, {
        headers: { Authorization: `Bearer ${authToken}` },
      })
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          if (active && data && Array.isArray(data.items)) {
            setHistoryItems(data.items)
          }
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [authToken])

  async function readResponse(response) {
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`)
    return data
  }

  async function openHistoryItem(id) {
    setError('')
    try {
      const response = await fetch(`${API_BASE}/api/problems/${id}`, {
        headers: authHeaders(),
      })
      const data = await readResponse(response)
      setPendingConfirmation(null)
      setStreamingPart1(null)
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
      setResultTab('solution')
      setActiveNav('home')
    } catch (err) {
      setHistoryError(err.message || 'Could not load saved problem.')
    }
  }

  async function removeHistoryItem(id) {
    setHistoryError('')
    try {
      const response = await fetch(`${API_BASE}/api/history/${id}`, {
        method: 'DELETE',
        headers: authHeaders(),
      })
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
          setActiveStage(payload.stage || '')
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
    setResultTab('solution')
    setPendingConfirmation(null)
    setStreamingPart1(null)
    setActiveStage('normalizing')
    setStageLabel('Reading & normalizing...')
    setIsSubmitting(true)

    try {
      let response
      if (images.length > 0) {
        const form = new FormData()
        form.append('text', problem.trim())
        for (const item of images) {
          form.append('image', item.file)
        }
        response = await fetch(`${API_BASE}/api/problems/solve-stream`, {
          method: 'POST',
          headers: authHeaders(),
          body: form,
        })
      } else {
        response = await fetch(`${API_BASE}/api/problems/solve-stream`, {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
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
          fetchHistory()
        },
      })
    } catch (requestError) {
      setError(requestError.message || 'Could not reach the backend.')
    } finally {
      setIsSubmitting(false)
      setActiveStage('')
      setStageLabel('')
    }
  }

  async function confirmTranscription(event) {
    event.preventDefault()
    if (!confirmedText.trim()) return
    setError('')
    setStreamingPart1(null)
    setActiveStage('solving')
    setStageLabel('Solving confirmed problem...')
    setIsSubmitting(true)
    try {
      const response = await fetch(`${API_BASE}/api/problems/solve-stream`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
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
          fetchHistory()
        },
      })
    } catch (requestError) {
      setError(requestError.message || 'Could not confirm the image text.')
    } finally {
      setIsSubmitting(false)
      setActiveStage('')
      setStageLabel('')
    }
  }

  function startNewProblem() {
    setProblem('')
    for (const item of images) URL.revokeObjectURL(item.url)
    setImages([])
    setPreviewTarget(null)
    setResult(null)
    setStreamingPart1(null)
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

  if (!authToken || !authUser) {
    return (
      <LoginPage
        apiBase={API_BASE}
        theme={theme}
        setTheme={setTheme}
        onSuccess={handleAuthSuccess}
      />
    )
  }

  return (
    <div className="workspace-shell" data-theme={theme}>
      <aside className="left-rail" aria-label="Primary navigation">
        <div className="rail-brand">
          <img
            className="rail-logo"
            src={theme === 'dark' ? '/easy-math-logo-dark.png' : '/easy-math-logo-light.png'}
            alt="Easy Math"
          />
          <span className="rail-tagline">Solve · Explore · Verify</span>
        </div>

        <nav className="rail-nav">
          <button
            type="button"
            className={`rail-link ${activeNav === 'home' ? 'is-active' : ''}`}
            onClick={() => setActiveNav('home')}
          >
            <span className="rail-icon" aria-hidden="true">⌂</span>
            <span>Home</span>
          </button>
          <button
            type="button"
            className={`rail-link ${activeNav === 'history' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveNav('history')
              fetchHistory()
            }}
          >
            <span className="rail-icon" aria-hidden="true">◷</span>
            <span>History</span>
          </button>
          <button
            type="button"
            className={`rail-link ${activeNav === 'settings' ? 'is-active' : ''}`}
            onClick={() => setActiveNav('settings')}
          >
            <span className="rail-icon" aria-hidden="true">⚙</span>
            <span>Settings</span>
          </button>
          <button
            type="button"
            className={`rail-link ${activeNav === 'about' ? 'is-active' : ''}`}
            onClick={() => setActiveNav('about')}
          >
            <span className="rail-icon" aria-hidden="true">ⓘ</span>
            <span>About</span>
          </button>
          {authUser?.role === 'admin' && (
            <button
              type="button"
              className={`rail-link ${activeNav === 'admin' ? 'is-active' : ''}`}
              onClick={() => setActiveNav('admin')}
            >
              <span className="rail-icon" aria-hidden="true">★</span>
              <span>Admin</span>
            </button>
          )}
        </nav>
      </aside>

      <div className="workspace-main">
        <header className="top-strip">
          <div className="status-wrap">
            <button
              type="button"
              className="status-chip"
              onClick={() => setStatusPopoverOpen((open) => !open)}
              aria-expanded={statusPopoverOpen}
            >
              <span className={`status-dot ${health?.status === 'ok' ? 'is-ready' : health?.reachable ? 'is-warn' : ''}`} />
              <span>{health?.status === 'ok' ? 'All systems ready' : health?.reachable ? 'Partial setup' : 'API offline'}</span>
              <span className="caret" aria-hidden="true">▾</span>
            </button>

            {statusPopoverOpen && (
              <div className="status-popover" role="region" aria-label="Service health details">
                <div className="popover-head">
                  <strong>Backend Services</strong>
                  <button className="text-button" type="button" onClick={refreshHealth} disabled={healthLoading}>
                    {healthLoading ? 'Checking…' : 'Refresh'}
                  </button>
                </div>
                {health?.reachable ? (
                  <div className="service-list">
                    {services.map(([name, value]) => (
                      <div className="service-row" key={name}>
                        <span>{name === 'cloudModel' ? 'Cloud orchestrator' : name === 'mathSpecialist' ? 'Cloud math solver' : name === 'webSearch' ? 'Online verification' : 'MongoDB'}</span>
                        <span className={value === 'ok' || value === 'configured' || value === 'optional' ? 'service-ready' : 'service-missing'}>{serviceLabel(value)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted-copy">API at <code>{API_BASE}</code> isn’t responding.</p>
                )}
              </div>
            )}
          </div>

          <div className="top-actions">
            <button
              className="glass-icon-btn"
              type="button"
              onClick={() => {
                setActiveNav('history')
                fetchHistory()
              }}
              title="Open History"
              aria-label="Open History"
            >
              ◷
            </button>
            <div className="dual-theme-pill" role="group" aria-label="Theme switcher">
              <button
                type="button"
                className={`theme-half ${theme === 'light' ? 'is-active' : ''}`}
                onClick={() => setTheme('light')}
                aria-label="Light mode"
                title="Light mode"
              >
                ☀
              </button>
              <button
                type="button"
                className={`theme-half ${theme === 'dark' ? 'is-active' : ''}`}
                onClick={() => setTheme('dark')}
                aria-label="Dark mode"
                title="Dark mode"
              >
                ☾
              </button>
            </div>
            <a
              className="glass-icon-btn"
              href="https://github.com/Darshan810/Full-Stack-Easy-math"
              target="_blank"
              rel="noreferrer"
              title="Original Local Model Project on GitHub"
              aria-label="GitHub repository"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.06 11.06 0 0 1 5.8 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.69 5.39-5.25 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
              </svg>
            </a>
            <button
              type="button"
              className="top-profile-pill"
              onClick={() => setActiveNav('settings')}
              title={`${authUser.email} · Click for settings`}
            >
              <span className="user-avatar" aria-hidden="true">{(userName || 'F').slice(0, 1).toUpperCase()}</span>
              <span className="profile-name">{userName || 'friend'}</span>
            </button>
            <button
              type="button"
              className="glass-icon-btn"
              onClick={handleLogout}
              title="Log out"
              aria-label="Log out"
            >
              ⎋
            </button>
          </div>
        </header>

        <div className="content-grid">
          <main className="center-stage">
            {!health?.reachable && health !== null && (
              <div className="notice error-notice" role="status">
                The API at <code>{API_BASE}</code> isn’t responding. Start the backend, then refresh.
              </div>
            )}

            {activeNav === 'home' && (
              <>
                <section
                  className={`composer-card ${isDragging ? 'is-dragging' : ''}`}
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
                    <div className="composer-head">
                      <label className="composer-title" htmlFor="problem-input">Enter your math problem</label>
                      <span className="char-counter">{problem.length} / 4,000</span>
                    </div>

                    <textarea
                      id="problem-input"
                      value={problem}
                      onChange={(event) => setProblem(event.target.value)}
                      placeholder="Type a problem, paste a screenshot (Ctrl+V), or drop up to 3 images..."
                      rows={4}
                      maxLength={4000}
                    />

                    {images.length > 0 && (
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
                    )}

                    {error && <div className="notice error-notice" role="alert">{error}</div>}

                    <div className="composer-toolbar">
                      <div className="toolbar-left">
                        <label className="attach-pill" htmlFor="image-input">
                          <span aria-hidden="true">📎</span>
                          <span>Add Images ({images.length}/3)</span>
                        </label>
                        <input id="image-input" className="visually-hidden" type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={chooseImages} />
                        <span className="hint-text">Ctrl + V to paste · Marker supported</span>
                      </div>

                      <div className="toolbar-right">
                        {(result || pendingConfirmation || streamingPart1) && (
                          <button className="secondary-button" type="button" onClick={startNewProblem}>Reset</button>
                        )}
                        <button className="solve-cta" type="submit" disabled={isSubmitting || (!problem.trim() && images.length === 0)}>
                          {isSubmitting ? <><span className="spinner" /> {stageLabel || 'Solving…'}</> : <>✦ Solve →</>}
                        </button>
                      </div>
                    </div>

                    <div className="sample-row">
                      <span className="try-label">✦ Try:</span>
                      {SAMPLE_PROBLEMS.map((sample) => (
                        <button
                          key={sample.label}
                          type="button"
                          className="sample-chip"
                          onClick={() => setProblem(sample.text)}
                        >
                          {sample.label}
                        </button>
                      ))}
                    </div>
                  </form>
                </section>

                {pendingConfirmation && (
                  <section className="solution-card" aria-labelledby="confirm-title">
                    <div className="result-heading">
                      <span className="result-icon warning-icon" aria-hidden="true">?</span>
                      <div>
                        <p className="eyebrow">Please check the transcription</p>
                        <h2 id="confirm-title">A symbol may be unclear</h2>
                      </div>
                    </div>
                    <p className="muted-copy">Confidence: {Math.round((pendingConfirmation.confidence || 0) * 100)}%. Edit the text below, then continue.</p>
                    {pendingConfirmation.notes && <p className="review-note">{pendingConfirmation.notes}</p>}
                    <form onSubmit={confirmTranscription}>
                      <textarea id="confirmed-text" value={confirmedText} onChange={(event) => setConfirmedText(event.target.value)} rows={3} maxLength={4000} />
                      <div className="toolbar-right" style={{ marginTop: '12px' }}>
                        <button className="solve-cta" type="submit" disabled={isSubmitting || !confirmedText.trim()}>
                          {isSubmitting ? 'Solving…' : 'Confirm & Solve →'}
                        </button>
                      </div>
                    </form>
                  </section>
                )}

                {(isSubmitting || streamingPart1 || result) && !pendingConfirmation && (
                  <WorkspaceSolutionCard
                    key={result?.problemId || result?.problem || 'live'}
                    isSubmitting={isSubmitting}
                    activeStage={activeStage}
                    streamingPart1={streamingPart1}
                    result={result}
                    resultTab={resultTab}
                    setResultTab={setResultTab}
                    userName={userName || 'friend'}
                    apiBase={API_BASE}
                    authToken={authToken}
                    onPreview={(src, title) => setPreviewTarget({ src, title, editable: false })}
                  />
                )}
              </>
            )}

            {activeNav === 'history' && (
              <section className="solution-card" aria-label="Full problem history">
                <div className="popover-head" style={{ marginBottom: '14px' }}>
                  <div>
                    <p className="eyebrow">Saved in MongoDB</p>
                    <h2 style={{ margin: 0 }}>Problem History</h2>
                  </div>
                  <button className="secondary-button" type="button" onClick={fetchHistory} disabled={historyLoading}>
                    {historyLoading ? 'Loading…' : 'Reload'}
                  </button>
                </div>
                {historyError && <div className="notice error-notice">{historyError}</div>}
                {!historyLoading && historyItems.length === 0 && <p className="muted-copy">No saved problems yet.</p>}
                <ul className="history-full-list">
                  {historyItems.map((item) => (
                    <li key={item._id} className="history-card-row">
                      <div className="history-row-text">
                        <strong>{item.normalizedProblem || item.originalInput}</strong>
                        <span>{relativeTime(item.createdAt)} · {item.solution?.finalAnswer ? `Answer: ${item.solution.finalAnswer.slice(0, 70)}` : item.status}</span>
                      </div>
                      <div className="history-row-actions">
                        <button type="button" className="secondary-button" onClick={() => openHistoryItem(item._id)}>Load</button>
                        <button type="button" className="text-button history-delete" onClick={() => removeHistoryItem(item._id)}>Delete</button>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {activeNav === 'settings' && (
              <section className="solution-card" aria-label="Workspace settings">
                <p className="eyebrow">Personalization</p>
                <h2 style={{ margin: '0 0 14px' }}>Workspace Settings</h2>
                <label className="field-label" htmlFor="settings-name">Display name (used in standby messages)</label>
                <input
                  id="settings-name"
                  className="settings-input"
                  type="text"
                  value={userName}
                  onChange={(e) => {
                    setUserName(e.target.value)
                    window.localStorage.setItem('easy-math-user', e.target.value)
                  }}
                  maxLength={24}
                  placeholder="Enter your name"
                />
                <div className="settings-meta">
                  <span>Account:</span>
                  <code>{authUser.email} ({authUser.role})</code>
                </div>
                <div className="settings-meta">
                  <span>API Endpoint:</span>
                  <code>{API_BASE}</code>
                </div>
                <div style={{ marginTop: '16px' }}>
                  <button type="button" className="secondary-button" onClick={handleLogout}>Log out</button>
                </div>
              </section>
            )}

            {activeNav === 'admin' && authUser?.role === 'admin' && (
              <AdminPanel apiBase={API_BASE} token={authToken} />
            )}

            {activeNav === 'about' && (
              <section className="solution-card" aria-label="About Easy Math">
                <p className="eyebrow">About</p>
                <h2 style={{ margin: '0 0 10px' }}>Easy Math — Local AI Edition</h2>
                <p className="muted-copy">
                  Dual-step AI math workspace combining orchestrator normalization & final review with Limite 1B local step-by-step solving, KaTeX typesetting, and deterministic verification.
                </p>
                <a className="solve-cta" style={{ textDecoration: 'none', width: 'fit-content' }} href="https://github.com/Darshan810/Full-Stack-Easy-math" target="_blank" rel="noreferrer">
                  View Repository on GitHub ↗
                </a>
              </section>
            )}
          </main>

          <aside className="right-history-rail" aria-label="Recent history">
            <div className="right-rail-head">
              <strong>◷ History</strong>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setActiveNav('history')
                  fetchHistory()
                }}
              >
                View All →
              </button>
            </div>
            {historyItems.length === 0 ? (
              <p className="muted-copy">Solved problems appear here once MongoDB is connected.</p>
            ) : (
              <ul className="mini-history-list">
                {historyItems.slice(0, 5).map((item) => (
                  <li key={item._id} className="mini-history-item">
                    <div className="mini-history-body">
                      <strong>{item.normalizedProblem || item.originalInput}</strong>
                      <span>{relativeTime(item.createdAt)}</span>
                    </div>
                    <button type="button" className="mini-load-btn" onClick={() => openHistoryItem(item._id)}>Load</button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        </div>
      </div>

      {previewTarget && (
        <ImageAnnotatorModal
          src={previewTarget.src}
          title={previewTarget.title}
          editable={previewTarget.editable}
          onSave={(blob) => saveMarkedImage(previewTarget.id, blob)}
          onClose={() => setPreviewTarget(null)}
        />
      )}
    </div>
  )
}

function WorkspaceSolutionCard({
  isSubmitting,
  activeStage,
  streamingPart1,
  result,
  resultTab,
  setResultTab,
  userName,
  apiBase,
  authToken,
  onPreview,
}) {
  const solution = result?.solution || {}
  const verification = result?.verification || {}
  const sources = result?.sources || verification.webSearch?.sources || []
  const mathStatus = verification.status || 'not_run'
  const cloudStatus = verification.cloudReview?.status || 'needs_review'

  const activeSteps = result ? (Array.isArray(solution.steps) ? solution.steps : []) : (streamingPart1?.steps || [])
  const [visibleSteps, setVisibleSteps] = useState(0)
  const [copiedKey, setCopiedKey] = useState('')

  useEffect(() => {
    if (visibleSteps >= activeSteps.length) return undefined
    const timer = setTimeout(() => setVisibleSteps((c) => c + 1), 160)
    return () => clearTimeout(timer)
  }, [visibleSteps, activeSteps.length])

  function copyText(key, text) {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(''), 1200)
    }).catch(() => {})
  }

  const stageIndex = PIPELINE_STAGES.findIndex((s) => s.id === activeStage)
  const allStepsShown = visibleSteps >= activeSteps.length
  const savedImageCount = result?.imageCount ?? (result?.hasImage || (result?.inputType && result?.inputType !== 'text') ? 1 : 0)

  return (
    <section className="solution-card" aria-live="polite">
      <div className="solution-tabs-bar">
        <div className="tabs-group" role="tablist">
          <button type="button" role="tab" aria-selected={resultTab === 'solution'} className={`tab-pill ${resultTab === 'solution' ? 'is-active' : ''}`} onClick={() => setResultTab('solution')}>
            ✦ Solution
          </button>
          <button type="button" role="tab" aria-selected={resultTab === 'sources'} className={`tab-pill ${resultTab === 'sources' ? 'is-active' : ''}`} onClick={() => setResultTab('sources')}>
            Sources ({sources.length})
          </button>
          <button type="button" role="tab" aria-selected={resultTab === 'verification'} className={`tab-pill ${resultTab === 'verification' ? 'is-active' : ''}`} onClick={() => setResultTab('verification')}>
            Verification
          </button>
        </div>
        <span className="mode-badge">▶ Step-by-step</span>
      </div>

      <div className="stepper-row" aria-label="Solve progress">
        <div className="stepper-track" aria-hidden="true">
          <div
            className="stepper-track-fill"
            style={{
              width: result ? '100%' : `${Math.max(0, stageIndex) * 33.33}%`,
            }}
          />
        </div>
        {PIPELINE_STAGES.map((stage, idx) => {
          const isDone = Boolean(result) || (stageIndex > idx)
          const isCurrent = isSubmitting && stageIndex === idx
          return (
            <div key={stage.id} className={`stepper-node ${isDone ? 'is-done' : ''} ${isCurrent ? 'is-current' : ''}`}>
              <span className="stepper-circle">{isDone ? '✓' : isCurrent ? '◌' : idx + 1}</span>
              <span className="stepper-label">{stage.label}</span>
            </div>
          )
        })}
      </div>

      {resultTab === 'solution' && (
        <>
          {(result?.problem || streamingPart1?.problem) && (
            <div className="problem-summary">
              <div className="summary-head">
                <span className="field-label">Problem</span>
                {result?.problemId && savedImageCount > 0 && (
                  <div className="saved-images-links">
                    {Array.from({ length: savedImageCount }, (_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="text-button"
                        onClick={() => onPreview(`${apiBase}/api/problems/${result.problemId}/image?index=${idx}&token=${encodeURIComponent(authToken)}`, `Saved image ${idx + 1}`)}
                      >
                        {savedImageCount > 1 ? `Preview image ${idx + 1}` : 'Preview saved image'}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <p><MathText text={result?.problem || streamingPart1?.problem} /></p>
            </div>
          )}

          {solution.method && <p className="method-label">{solution.method}</p>}

          {activeSteps.length > 0 ? (
            <ol className="steps-list">
              {activeSteps.slice(0, visibleSteps).map((step, index) => (
                <li key={`${index}-${step}`} className="step-card step-fade-in">
                  <span className="step-pill">Step {index + 1}</span>
                  <div className="step-body"><MathText text={step} /></div>
                  <button
                    type="button"
                    className="copy-btn"
                    onClick={() => copyText(`step-${index}`, step)}
                    title="Copy step"
                  >
                    {copiedKey === `step-${index}` ? '✓ Copied' : 'Copy'}
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            !isSubmitting && result && (
              <p className="solution-text"><MathText text={solution.finalAnswer || 'No formatted steps returned.'} /></p>
            )
          )}

          {isSubmitting && !result && allStepsShown && (
            <div className="standby-tag" role="status">
              <span className="standby-icon" aria-hidden="true">✓</span>
              <span>Verifying next steps, please standby {userName}…</span>
            </div>
          )}

          {result && allStepsShown && solution.finalAnswer && (
            <div className="final-answer-spotlight step-fade-in">
              <div className="final-answer-left">
                <span className="trophy-badge" aria-hidden="true">🏆</span>
                <div>
                  <span className="field-label">Final Answer</span>
                  <div className="final-math"><MathText text={solution.finalAnswer} displayMath /></div>
                </div>
              </div>
              <button
                type="button"
                className="solve-cta"
                onClick={() => copyText('final', solution.finalAnswer)}
              >
                {copiedKey === 'final' ? '✓ Copied' : 'Copy Answer'}
              </button>
            </div>
          )}

          {result && (
            <div className="verification-summary-strip">
              <span className={mathStatus === 'verified' ? 'v-pass' : 'v-neutral'}>
                {mathStatus === 'verified' ? '✓' : '•'} Math Check ({mathStatus.replaceAll('_', ' ')})
              </span>
              <span className={cloudStatus === 'verified' ? 'v-pass' : 'v-neutral'}>
                {cloudStatus === 'verified' ? '✓' : '•'} Cloud Review ({cloudStatus.replaceAll('_', ' ')})
              </span>
              <span className={verification.webSearch?.status === 'searched' ? 'v-pass' : 'v-neutral'}>
                {verification.webSearch?.status === 'searched' ? '✓' : '•'} Online Search ({sources.length})
              </span>
              <button type="button" className="text-button" onClick={() => setResultTab('verification')}>
                Details →
              </button>
            </div>
          )}
        </>
      )}

      {resultTab === 'sources' && (
        <div className="sources-block">
          {sources.length > 0 ? (
            <ul>
              {sources.map((source, index) => (
                <li key={`${source.url}-${index}`}>
                  <a href={source.url} target="_blank" rel="noreferrer">{source.title || source.url}</a>
                  {source.snippet && <p>{source.snippet}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted-copy">No external web sources were attached for this solve.</p>
          )}
        </div>
      )}

      {resultTab === 'verification' && (
        <div className="verification-panel">
          <div className="verification-grid">
            <div className="verification-item">
              <span className="field-label">Math check ({verification.tool || 'engine'})</span>
              <strong className={`verification-value ${mathStatus === 'verified' ? 'positive' : 'caution'}`}>{mathStatus.replaceAll('_', ' ')}</strong>
              {verification.reason && <p>{verification.reason}</p>}
            </div>
            <div className="verification-item">
              <span className="field-label">Cloud review</span>
              <strong className={`verification-value ${cloudStatus === 'verified' ? 'positive' : 'caution'}`}>{cloudStatus.replaceAll('_', ' ')}</strong>
              {verification.cloudReview?.notes && <p>{verification.cloudReview.notes}</p>}
            </div>
            <div className="verification-item">
              <span className="field-label">Online search</span>
              <strong className={`verification-value ${verification.webSearch?.status === 'searched' ? 'positive' : 'caution'}`}>{(verification.webSearch?.status || 'not_run').replaceAll('_', ' ')}</strong>
              {verification.webSearch?.query && <p>{verification.webSearch.query}</p>}
            </div>
          </div>
          {Array.isArray(solution.assumptions) && solution.assumptions.length > 0 && (
            <div className="assumptions-block">
              <span className="field-label">Assumptions</span>
              <ul>{solution.assumptions.map((assumption, index) => <li key={`${index}-${assumption}`}><MathText text={assumption} /></li>)}</ul>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

export default App
