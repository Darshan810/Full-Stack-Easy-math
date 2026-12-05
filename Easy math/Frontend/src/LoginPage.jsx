import { useState } from 'react'

function passwordChecks(pw) {
  return {
    length: pw.length >= 8,
    upper: /[A-Z]/.test(pw),
    lower: /[a-z]/.test(pw),
    digit: /[0-9]/.test(pw),
  }
}

export function LoginPage({ apiBase, theme, setTheme, onSuccess }) {
  const [mode, setMode] = useState('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const checks = passwordChecks(password)
  const passwordStrong = checks.length && checks.upper && checks.lower && checks.digit

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setLoading(true)
    try {
      const endpoint = mode === 'signup' ? '/api/auth/register' : '/api/auth/login'
      const body = mode === 'signup'
        ? { name: name.trim(), email: email.trim(), password }
        : { identifier: email.trim(), password }

      const response = await fetch(`${apiBase}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || `Authentication failed (${response.status})`)
      onSuccess(data)
    } catch (err) {
      setError(err.message || 'Could not sign in.')
    } finally {
      setLoading(false)
    }
  }

  async function handleGuest() {
    setError('')
    setLoading(true)
    try {
      const response = await fetch(`${apiBase}/api/auth/guest`, { method: 'POST' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not start guest session.')
      onSuccess(data)
    } catch (err) {
      setError(err.message || 'Could not reach server.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-shell" data-theme={theme}>
      <div className="login-top-right">
        <div className="dual-theme-pill" role="group" aria-label="Theme switcher">
          <button type="button" className={`theme-half ${theme === 'light' ? 'is-active' : ''}`} onClick={() => setTheme('light')} aria-label="Light mode">☀</button>
          <button type="button" className={`theme-half ${theme === 'dark' ? 'is-active' : ''}`} onClick={() => setTheme('dark')} aria-label="Dark mode">☾</button>
        </div>
      </div>

      <div className="login-center">
        <img
          className="login-logo"
          src={theme === 'dark' ? '/easy-math-logo-dark.png' : '/easy-math-logo-light.png'}
          alt="Easy Math"
        />
        <p className="login-tagline">— Solve · Explore · Learn —</p>

        <div className="speech-bubble">
          It would be great if <strong>U tell me u r name budd</strong> ♡
        </div>

        <div className="login-card">
          <div className="login-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={`login-tab ${mode === 'login' ? 'is-active' : ''}`}
              onClick={() => { setMode('login'); setError('') }}
            >
              👤 Login
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              className={`login-tab ${mode === 'signup' ? 'is-active' : ''}`}
              onClick={() => { setMode('signup'); setError('') }}
            >
              ✎ Sign Up
            </button>
          </div>

          <form onSubmit={handleSubmit} className="login-form">
            {mode === 'signup' && (
              <div className="input-pill-wrap">
                <span className="input-icon" aria-hidden="true">☺</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter your name"
                  maxLength={40}
                  required
                />
              </div>
            )}

            <div className="input-pill-wrap">
              <span className="input-icon" aria-hidden="true">👤</span>
              <input
                type={mode === 'signup' ? 'email' : 'text'}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={mode === 'signup' ? 'Enter your Gmail (@gmail.com)' : 'Enter your Gmail or username'}
                required
              />
            </div>

            <div className="input-pill-wrap">
              <span className="input-icon" aria-hidden="true">🔒</span>
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                required
              />
              <button
                type="button"
                className="eye-btn"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? '🙈' : '👁'}
              </button>
            </div>

            {mode === 'signup' && password.length > 0 && (
              <div className="pw-rules">
                <span className={checks.length ? 'ok' : ''}>✓ 8+ chars</span>
                <span className={checks.upper ? 'ok' : ''}>✓ Uppercase</span>
                <span className={checks.lower ? 'ok' : ''}>✓ Lowercase</span>
                <span className={checks.digit ? 'ok' : ''}>✓ Number</span>
              </div>
            )}

            {error && <div className="notice error-notice" role="alert">{error}</div>}

            <button
              type="submit"
              className="solve-cta login-submit"
              disabled={loading || (mode === 'signup' && !passwordStrong)}
            >
              {loading ? 'Please wait…' : mode === 'signup' ? 'Create Account →' : 'Login →'}
            </button>
          </form>

          <div className="or-divider"><span>or</span></div>

          <button type="button" className="guest-btn" onClick={handleGuest} disabled={loading}>
            🕵️ Login as Guest
          </button>

          <p className="login-switch-copy">
            {mode === 'login' ? (
              <>New here? <button type="button" className="text-button" onClick={() => { setMode('signup'); setError('') }}>Create an account →</button></>
            ) : (
              <>Already have an account? <button type="button" className="text-button" onClick={() => { setMode('login'); setError('') }}>Login →</button></>
            )}
          </p>
        </div>
      </div>
    </div>
  )
}
