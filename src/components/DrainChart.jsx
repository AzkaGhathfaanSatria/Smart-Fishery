import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceArea,
  ResponsiveContainer,
} from 'recharts'
import { hhmm } from '../lib/format'
import { timeTicks, tooltipStyle } from './chartUtils'

const tick = { fontFamily: 'var(--f-body)', fontSize: 12, fill: 'var(--ink-2)' }

export default function DrainChart({ series, events }) {
  const from = series[0].ts
  const to = series[series.length - 1].ts
  const visible = events.filter((e) => e.end.getTime() >= from && e.start.getTime() <= to)

  return (
    <ResponsiveContainer width="100%" height={240}>
      <AreaChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="flowFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3566D6" stopOpacity="0.45" />
            <stop offset="1" stopColor="#3566D6" stopOpacity="0.03" />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="var(--line)" vertical={false} />
        <XAxis
          dataKey="ts"
          type="number"
          domain={['dataMin', 'dataMax']}
          ticks={timeTicks(series)}
          tickFormatter={(v) => hhmm(new Date(v))}
          tick={tick}
          axisLine={{ stroke: 'var(--line-strong)' }}
          tickLine={false}
        />
        <YAxis
          domain={[0, (max) => Math.max(30, Math.ceil(max / 10) * 10)]}
          tick={tick}
          axisLine={false}
          tickLine={false}
          width={52}
          unit=" L"
        />
        {visible.map((e) => (
          <ReferenceArea
            key={e.id}
            x1={Math.max(from, e.start.getTime())}
            x2={Math.min(to, e.end.getTime())}
            fill={e.notes.length ? '#C23B3B' : '#3566D6'}
            fillOpacity={0.12}
            stroke="none"
          />
        ))}
        <Tooltip
          contentStyle={tooltipStyle}
          labelFormatter={(v) => hhmm(new Date(v))}
          formatter={(value) => [`${value} L/menit`, 'Debit']}
        />
        <Area
          type="monotone"
          dataKey="flow"
          stroke="#3566D6"
          strokeWidth={2.5}
          fill="url(#flowFill)"
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  )
}
