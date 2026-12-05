import { useEffect, useRef, useState } from 'react'

const MARKER_COLORS = [
  { label: 'Red', value: '#ef4444' },
  { label: 'Purple', value: '#7150b5' },
  { label: 'Yellow', value: '#facc15' },
  { label: 'Green', value: '#22c55e' },
  { label: 'Blue', value: '#38bdf8' },
]

const BRUSH_SIZES = [
  { label: 'Thin', size: 4 },
  { label: 'Medium', size: 8 },
  { label: 'Thick', size: 16 },
]

export function ImageAnnotatorModal({ src, title, editable = false, onSave, onClose }) {
  const canvasRef = useRef(null)
  const baseImageRef = useRef(null)
  const strokesRef = useRef([])
  const currentStrokeRef = useRef(null)

  const [color, setColor] = useState(MARKER_COLORS[0].value)
  const [brushSize, setBrushSize] = useState(8)
  const [markerEnabled, setMarkerEnabled] = useState(editable)
  const [hasStrokes, setHasStrokes] = useState(false)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  function redrawCanvas() {
    const canvas = canvasRef.current
    const img = baseImageRef.current
    if (!canvas || !img) return
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

    for (const stroke of strokesRef.current) {
      if (!stroke.points.length) continue
      ctx.save()
      ctx.strokeStyle = stroke.color
      ctx.lineWidth = stroke.size
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.globalAlpha = stroke.color === '#facc15' ? 0.45 : 0.92
      ctx.beginPath()
      ctx.moveTo(stroke.points[0].x, stroke.points[0].y)
      for (let i = 1; i < stroke.points.length; i += 1) {
        ctx.lineTo(stroke.points[i].x, stroke.points[i].y)
      }
      if (stroke.points.length === 1) {
        ctx.lineTo(stroke.points[0].x + 0.01, stroke.points[0].y + 0.01)
      }
      ctx.stroke()
      ctx.restore()
    }
  }

  useEffect(() => {
    if (!src) return undefined
    let active = true
    const img = new Image()
    img.onload = () => {
      if (!active) return
      baseImageRef.current = img
      const canvas = canvasRef.current
      if (canvas) {
        canvas.width = img.naturalWidth || 800
        canvas.height = img.naturalHeight || 600
      }
      strokesRef.current = []
      setHasStrokes(false)
      setLoaded(true)
      redrawCanvas()
    }
    img.src = src
    return () => {
      active = false
    }
  }, [src])

  function canvasPoint(event) {
    const canvas = canvasRef.current
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    }
  }

  function handlePointerDown(event) {
    if (!editable || !markerEnabled || !loaded) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const scale = Math.max(1, (canvasRef.current?.width || 800) / 800)
    const stroke = {
      color,
      size: brushSize * scale,
      points: [canvasPoint(event)],
    }
    currentStrokeRef.current = stroke
    strokesRef.current = [...strokesRef.current, stroke]
    setHasStrokes(true)
    redrawCanvas()
  }

  function handlePointerMove(event) {
    if (!currentStrokeRef.current) return
    currentStrokeRef.current.points.push(canvasPoint(event))
    redrawCanvas()
  }

  function handlePointerUp() {
    currentStrokeRef.current = null
  }

  function undoStroke() {
    if (!strokesRef.current.length) return
    strokesRef.current = strokesRef.current.slice(0, -1)
    setHasStrokes(strokesRef.current.length > 0)
    redrawCanvas()
  }

  function clearStrokes() {
    strokesRef.current = []
    setHasStrokes(false)
    redrawCanvas()
  }

  function saveAnnotated() {
    const canvas = canvasRef.current
    if (!canvas || !onSave) return
    canvas.toBlob((blob) => {
      if (!blob) return
      onSave(blob)
    }, 'image/png')
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title || 'Image preview'}>
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <p className="eyebrow">{editable ? 'Preview & Mark' : 'Image Preview'}</p>
            <h3>{title || 'Uploaded image'}</h3>
          </div>
          <button type="button" className="secondary-button" onClick={onClose}>Close</button>
        </div>

        {editable && (
          <div className="marker-toolbar">
            <button
              type="button"
              className={`secondary-button ${markerEnabled ? 'is-active-tool' : ''}`}
              onClick={() => setMarkerEnabled((v) => !v)}
            >
              {markerEnabled ? 'Marker: ON' : 'Marker: OFF'}
            </button>

            <div className="marker-swatches" role="group" aria-label="Marker colors">
              {MARKER_COLORS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={`color-swatch ${color === item.value ? 'is-selected' : ''}`}
                  style={{ background: item.value }}
                  onClick={() => {
                    setColor(item.value)
                    setMarkerEnabled(true)
                  }}
                  aria-label={`${item.label} marker`}
                  title={item.label}
                />
              ))}
            </div>

            <div className="marker-sizes" role="group" aria-label="Marker size">
              {BRUSH_SIZES.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className={`text-button ${brushSize === item.size ? 'is-active-size' : ''}`}
                  onClick={() => setBrushSize(item.size)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="marker-actions">
              <button type="button" className="text-button" onClick={undoStroke} disabled={!hasStrokes}>Undo</button>
              <button type="button" className="text-button" onClick={clearStrokes} disabled={!hasStrokes}>Clear</button>
            </div>
          </div>
        )}

        <div className="modal-canvas-wrap">
          {editable ? (
            <canvas
              ref={canvasRef}
              className={`annotator-canvas ${markerEnabled ? 'can-draw' : ''}`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            />
          ) : (
            <img className="modal-preview-image" src={src} alt={title || 'Preview'} />
          )}
        </div>

        {editable && (
          <div className="modal-footer">
            <span className="muted-inline">Circle or highlight the exact part you want Easy Math to focus on.</span>
            <button type="button" className="primary-button" onClick={saveAnnotated} disabled={!loaded}>
              Save marking
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
