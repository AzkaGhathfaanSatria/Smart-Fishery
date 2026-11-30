// Logika deteksi pembuangan. Fungsi murni: dipakai oleh simulasi sekarang
// dan bisa dipakai apa adanya untuk data nyata dari ESP32 (MQTT).
//
// Aturan:
//  1. Debit >= drainMinFlow mulai dihitung sebagai kandidat pembuangan.
//  2. Kandidat menjadi pembuangan setelah bertahan drainMinSeconds.
//  3. Pembuangan selesai setelah debit di bawah batas selama END_GRACE_MS.

const END_GRACE_MS = 5000

export const initialDrain = { phase: 'idle', aboveMs: 0, belowMs: 0, current: null }

export function stepDrain(state, sample, cfg, dtMs, now) {
  const flowing = sample.flow >= cfg.drainMinFlow
  const dtSec = dtMs / 1000

  if (state.phase === 'idle') {
    if (!flowing) return { state, finished: null }
    return {
      state: {
        phase: 'detecting',
        aboveMs: dtMs,
        belowMs: 0,
        current: {
          startedAt: now,
          volumeL: (sample.flow / 60) * dtSec,
          peakFlow: sample.flow,
          turbSum: sample.turbidity,
          samples: 1,
        },
      },
      finished: null,
    }
  }

  if (state.phase === 'detecting') {
    if (!flowing) return { state: initialDrain, finished: null } // hanya riak, abaikan
    const aboveMs = state.aboveMs + dtMs
    return {
      state: {
        ...state,
        phase: aboveMs >= cfg.drainMinSeconds * 1000 ? 'draining' : 'detecting',
        aboveMs,
        current: accumulate(state.current, sample, dtSec),
      },
      finished: null,
    }
  }

  // phase === 'draining'
  if (flowing) {
    return {
      state: { ...state, belowMs: 0, current: accumulate(state.current, sample, dtSec) },
      finished: null,
    }
  }
  const belowMs = state.belowMs + dtMs
  if (belowMs < END_GRACE_MS) {
    return { state: { ...state, belowMs }, finished: null }
  }
  return { state: initialDrain, finished: finalize(state.current, belowMs, cfg, now) }
}

function accumulate(c, sample, dtSec) {
  return {
    ...c,
    volumeL: c.volumeL + (sample.flow / 60) * dtSec,
    peakFlow: Math.max(c.peakFlow, sample.flow),
    turbSum: c.turbSum + sample.turbidity,
    samples: c.samples + 1,
  }
}

export function buildEvent(id, start, end, volumeL, peakFlow, avgTurbidity, cfg) {
  const notes = []
  if (avgTurbidity >= cfg.turbidityMax) notes.push('Air buangan keruh')
  if (volumeL > cfg.drainMaxVolume) notes.push('Volume melebihi batas')
  return {
    id,
    start,
    end,
    durationS: (end - start) / 1000,
    volumeL,
    peakFlow,
    avgTurbidity,
    notes,
  }
}

function finalize(c, belowMs, cfg, now) {
  const end = new Date(now.getTime() - belowMs)
  return buildEvent(
    `live-${c.startedAt.getTime()}`,
    c.startedAt,
    end,
    c.volumeL,
    c.peakFlow,
    c.turbSum / c.samples,
    cfg,
  )
}
