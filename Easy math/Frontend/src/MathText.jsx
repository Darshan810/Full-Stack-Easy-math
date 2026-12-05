import katex from 'katex'
import 'katex/dist/katex.min.css'

const MATH_SEGMENT_RE = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?:\\.|[^$\\])+\$)/g

function escapeHtml(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function renderKatexHtml(tex, displayMode) {
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: false,
    })
  } catch {
    return escapeHtml(tex)
  }
}

export function MathText({ text, displayMath = false }) {
  if (typeof text !== 'string' || !text.trim()) return null

  const parts = text.split(MATH_SEGMENT_RE)
  const hasDelimiters = parts.length > 1
  const looksLikeProse = /\b(?:because|therefore|no solution|no real solution|undefined|there is|there are)\b/i.test(text)

  if (displayMath && !hasDelimiters && !looksLikeProse) {
    const cleaned = text.replace(/^\\boxed\{([\s\S]*)\}$/, '$1').trim()
    return (
      <span
        className="math-display"
        dangerouslySetInnerHTML={{ __html: renderKatexHtml(cleaned, true) }}
      />
    )
  }

  if (!hasDelimiters) {
    return <>{text}</>
  }

  return (
    <>
      {parts.map((part, index) => {
        if (!part) return null
        if (part.startsWith('$$') && part.endsWith('$$')) {
          return (
            <span
              key={index}
              className="math-display"
              dangerouslySetInnerHTML={{ __html: renderKatexHtml(part.slice(2, -2).trim(), true) }}
            />
          )
        }
        if (part.startsWith('\\[') && part.endsWith('\\]')) {
          return (
            <span
              key={index}
              className="math-display"
              dangerouslySetInnerHTML={{ __html: renderKatexHtml(part.slice(2, -2).trim(), true) }}
            />
          )
        }
        if ((part.startsWith('$') && part.endsWith('$')) || (part.startsWith('\\(') && part.endsWith('\\)'))) {
          const inner = part.startsWith('$') ? part.slice(1, -1) : part.slice(2, -2)
          return (
            <span
              key={index}
              className="math-inline"
              dangerouslySetInnerHTML={{ __html: renderKatexHtml(inner.trim(), false) }}
            />
          )
        }
        return <span key={index}>{part}</span>
      })}
    </>
  )
}
