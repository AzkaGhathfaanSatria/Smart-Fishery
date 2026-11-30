import { hhmm } from '../lib/format'

export default function Notes({ notes, limit = 8 }) {
  if (!notes.length) {
    return <p className="muted">Belum ada kejadian. Pakan dan pembuangan akan tercatat di sini.</p>
  }
  return (
    <ol className="notes">
      {notes.slice(0, limit).map((n) => (
        <li key={n.id} className={`note note-${n.tone}`}>
          <time className="note-time">{hhmm(n.at)}</time>
          <span className={`note-node note-node-${n.kind}`} aria-hidden="true" />
          <p>{n.text}</p>
        </li>
      ))}
    </ol>
  )
}
