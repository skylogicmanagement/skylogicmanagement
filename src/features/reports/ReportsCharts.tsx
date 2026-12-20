import { Activity, Gauge, Plane } from 'lucide-react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

type ReportType = 'flights' | 'maintenance' | 'operations'
type TrendMetric = 'primary' | 'secondary'
type TrendPoint = { day: string; label: string; value: number; records: number }
type DroneTotal = { id: string; name: string; hours: number; flights: number }
type MaintenanceTotal = { name: string; records: number; cost: number }

type ReportsChartsProps = {
  reportType: ReportType
  loading: boolean
  title: string
  unit: string
  color: string
  trendData: TrendPoint[]
  trendMetric: TrendMetric
  metricOptions: Array<{ value: TrendMetric; label: string }>
  startDate: string
  endDate: string
  todayDate: string
  droneTotals: DroneTotal[]
  maintenanceTotals: MaintenanceTotal[]
  onMetricChange: (metric: TrendMetric) => void
  onPeriodChange: (days: number) => void
}

function formatNumber(value: number, maximumFractionDigits = 1) {
  return new Intl.NumberFormat('es-CO', { maximumFractionDigits }).format(value)
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(value)
}

export default function ReportsCharts({
  reportType,
  loading,
  title,
  unit,
  color,
  trendData,
  trendMetric,
  metricOptions,
  startDate,
  endDate,
  todayDate,
  droneTotals,
  maintenanceTotals,
  onMetricChange,
  onPeriodChange,
}: ReportsChartsProps) {
  const total = trendData.reduce((sum, point) => sum + point.value, 0)
  const average = trendData.length ? total / trendData.length : 0
  const palette = ['#41c7b2', '#4c9dff', '#b28cff', '#ffb454', '#f27691', '#69b7d4']

  return (
    <section className={`reports-insights-grid ${reportType === 'operations' ? 'reports-trend-wide' : ''}`}>
      <article className="reports-chart-panel">
        <header className="reports-chart-heading">
          <div>
            <span className="reports-chart-eyebrow"><Activity size={13} /> TENDENCIA DEL PERIODO</span>
            <h2>{title}</h2>
            <p>{trendData.length ? `${trendData.length} días con actividad` : 'Sin actividad registrada en este rango'}</p>
          </div>
          <div className="reports-chart-controls">
            <div className="reports-segmented" aria-label="Métrica del gráfico">
              {metricOptions.map(({ value, label }) => (
                <button key={value} type="button" className={trendMetric === value ? 'is-selected' : ''} onClick={() => onMetricChange(value)}>{label}</button>
              ))}
            </div>
            <div className="reports-periods" aria-label="Rango rápido">
              {[7, 30, 90].map((days) => (
                <button
                  key={days}
                  type="button"
                  className={endDate === todayDate && startDate === new Date(Date.parse(`${todayDate}T12:00:00.000Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10) ? 'is-selected' : ''}
                  onClick={() => onPeriodChange(days)}
                >
                  {days} d
                </button>
              ))}
            </div>
          </div>
        </header>
        <div className="reports-trend-summary">
          <strong>{unit === 'COP' ? formatCurrency(total) : `${formatNumber(total, 2)} ${unit}`}</strong>
          <span>Total del periodo</span>
          <i />
          <strong>{formatNumber(average, 2)}</strong>
          <span>Promedio por día activo</span>
        </div>
        <div className="reports-trend-chart">
          {loading ? <div className="reports-message">Actualizando tendencias…</div> : trendData.length === 0 ? (
            <div className="reports-chart-empty"><Activity size={22} /><strong>Sin datos para graficar</strong><span>Prueba con un rango de fechas más amplio.</span></div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData} margin={{ top: 10, right: 12, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="report-trend-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={color} stopOpacity={0.3} />
                    <stop offset="95%" stopColor={color} stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="4 5" />
                <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: 'var(--muted-2)', fontSize: 10 }} interval="preserveStartEnd" />
                <YAxis axisLine={false} tickLine={false} tick={{ fill: 'var(--muted-2)', fontSize: 10 }} tickFormatter={(value) => formatNumber(Number(value), 0)} />
                <Tooltip
                  contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, color: 'var(--text)' }}
                  formatter={(value) => [unit === 'COP' ? formatCurrency(Number(value)) : `${formatNumber(Number(value), 2)} ${unit}`, title]}
                />
                <Area type="monotone" dataKey="value" name={title} stroke={color} strokeWidth={2.5} fill="url(#report-trend-fill)" activeDot={{ r: 5, strokeWidth: 0 }} />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </article>
      {reportType === 'flights' && (
        <article className="reports-chart-panel">
          <header className="reports-chart-heading">
            <div><span className="reports-chart-eyebrow"><Plane size={13} /> FLOTA</span><h2>Horas por dron</h2><p>Comparativo de actividad en el periodo</p></div>
          </header>
          {droneTotals.length === 0 ? (
            <div className="reports-chart-empty"><Plane size={22} /><strong>Aún no hay vuelos</strong><span>El comparativo aparecerá al registrar actividad.</span></div>
          ) : (
            <div className="reports-secondary-chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={droneTotals} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
                  <CartesianGrid horizontal={false} stroke="var(--chart-grid)" strokeDasharray="4 5" />
                  <XAxis type="number" axisLine={false} tickLine={false} tick={{ fill: 'var(--muted-2)', fontSize: 10 }} />
                  <YAxis type="category" dataKey="name" width={86} axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 10 }} />
                  <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, color: 'var(--text)' }} formatter={(value) => [`${formatNumber(Number(value), 2)} h`, 'Horas']} />
                  <Bar dataKey="hours" name="Horas" fill="#4c9dff" radius={[0, 5, 5, 0]} maxBarSize={24} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="reports-chart-footnote">{droneTotals.length} drones con actividad · selecciona un dron arriba para filtrar</div>
        </article>
      )}
      {reportType === 'maintenance' && (
        <article className="reports-chart-panel">
          <header className="reports-chart-heading">
            <div><span className="reports-chart-eyebrow"><Gauge size={13} /> MANTENIMIENTO</span><h2>Intervenciones por tipo</h2><p>Distribución de los trabajos registrados</p></div>
          </header>
          {maintenanceTotals.length === 0 ? (
            <div className="reports-chart-empty"><Gauge size={22} /><strong>Sin intervenciones</strong><span>Los tipos de mantenimiento se mostrarán aquí.</span></div>
          ) : (
            <div className="reports-secondary-chart reports-maintenance-chart">
              <div className="reports-pie-wrap">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={maintenanceTotals} dataKey="records" nameKey="name" innerRadius={54} outerRadius={78} paddingAngle={3} stroke="none">
                      {maintenanceTotals.map((entry, index) => <Cell key={entry.name} fill={palette[index % palette.length]} />)}
                    </Pie>
                    <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, color: 'var(--text)' }} formatter={(value) => [`${value} registros`, 'Intervenciones']} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="reports-chart-legend">
                {maintenanceTotals.map((entry, index) => <span key={entry.name}><i style={{ backgroundColor: palette[index % palette.length] }} />{entry.name}<strong>{entry.records}</strong></span>)}
              </div>
            </div>
          )}
        </article>
      )}
    </section>
  )
}
