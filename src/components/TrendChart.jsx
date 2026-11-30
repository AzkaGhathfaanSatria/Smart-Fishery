import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts'
import { hhmm } from '../lib/format'
import { timeTicks, tooltipStyle } from './chartUtils'

const tick = { fontFamily: 'var(--f-body)', fontSize: 12, fill: 'var(--ink-2)' }

export default function TrendChart({ series, settings }) {
  return (
    <ResponsiveContainer width="100%" height={230}>
      <LineChart data={series} margin={{ top: 8, right: 4, left: -14, bottom: 0 }}>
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
          yAxisId="temp"
          domain={[
            (min) => Math.floor(Math.min(min, settings.tempMin) - 1),
            (max) => Math.ceil(Math.max(max, settings.tempMax) + 1),
          ]}
          tick={tick}
          axisLine={false}
          tickLine={false}
          width={44}
        />
        <YAxis
          yAxisId="turb"
          orientation="right"
          domain={[0, (max) => Math.max(60, Math.ceil(max / 10) * 10)]}
          tick={tick}
          axisLine={false}
          tickLine={false}
          width={44}
        />
        <ReferenceLine yAxisId="temp" y={settings.tempMax} stroke="#D9573B" strokeDasharray="4 4" strokeOpacity={0.5} />
        <ReferenceLine yAxisId="temp" y={settings.tempMin} stroke="#D9573B" strokeDasharray="4 4" strokeOpacity={0.5} />
        <Tooltip
          contentStyle={tooltipStyle}
          labelFormatter={(v) => hhmm(new Date(v))}
          formatter={(value, name) => [value, name]}
        />
        <Legend verticalAlign="top" height={30} wrapperStyle={{ fontFamily: 'var(--f-body)', fontSize: 13 }} />
        <Line
          yAxisId="temp"
          type="monotone"
          dataKey="temp"
          name="Suhu (°C)"
          stroke="#D9573B"
          strokeWidth={2.5}
          dot={false}
          isAnimationActive={false}
        />
        <Line
          yAxisId="turb"
          type="monotone"
          dataKey="turbidity"
          name="Kekeruhan (NTU)"
          stroke="#2F6FA8"
          strokeWidth={2.5}
          dot={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  )
}
