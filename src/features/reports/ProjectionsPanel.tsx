import { Activity, CalendarDays, Droplets, Plane, RefreshCw, Sprout } from 'lucide-react'
import { useMemo, useState } from 'react'

export type ProjectionOperation = {
  id: string
  status: string
  farm_id: string
  farm_name: string
  departure_at: string
  drone_asset_id: string | null
  drone_name: string
  pilot_id: string | null
  pilot_name: string
  flight_time_minutes: number | null
  area_ha: number | null
  total_liters: number | null
  takeoff_count: number | null
}

function dateKey(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}-${values.month}-${values.day}`
}

function shiftDateKey(value: string, days: number) {
  const date = new Date(`${value}T12:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function formatNumber(value: number, maximumFractionDigits = 1) {
  return new Intl.NumberFormat('es-CO', { maximumFractionDigits }).format(value)
}

function formatHours(value: number) {
  return new Intl.NumberFormat('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
}

function formatTargetDate(value: string) {
  return new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeZone: 'America/Bogota' })
    .format(new Date(`${value}T17:00:00.000Z`))
}

function averagePerDay(total: number, days: number) {
  return total / days
}

type ProjectionGroup = {
  id: string
  name: string
  currentHours: number
  currentFlights: number
  currentArea: number
  currentLiters: number
  averageDailyHours: number
  addedHours: number
  projectedHours: number
  flights: number
  projectedFlights: number
  area: number
  projectedArea: number
  liters: number
  projectedLiters: number
}

export function ProjectionsPanel({
  operations,
  loading,
  todayDate,
  onRefresh,
}: {
  operations: ProjectionOperation[]
  loading: boolean
  todayDate: string
  onRefresh: () => void
}) {
  const [historyDays, setHistoryDays] = useState(90)
  const [targetDate, setTargetDate] = useState(() => shiftDateKey(todayDate, 90))
  const effectiveTargetDate = targetDate || shiftDateKey(todayDate, 1)
  const dateDifference = Date.parse(`${effectiveTargetDate}T12:00:00.000Z`) - Date.parse(`${todayDate}T12:00:00.000Z`)
  const futureDays = Number.isFinite(dateDifference) ? Math.max(0, Math.round(dateDifference / 86_400_000)) : 0
  const historyStart = shiftDateKey(todayDate, -(historyDays - 1))

  const projection = useMemo(() => {
    const validOperations = operations.filter((operation) =>
      operation.status !== 'cancelled'
      && operation.drone_asset_id
      && operation.departure_at
      && dateKey(new Date(operation.departure_at)) <= todayDate,
    )
    const recentOperations = validOperations.filter((operation) => dateKey(new Date(operation.departure_at)) >= historyStart)
    const lifetimeHours = validOperations.reduce((sum, operation) =>
      sum + (operation.flight_time_minutes ?? 0) / 60, 0)
    const recentHours = recentOperations.reduce((sum, operation) =>
      sum + (operation.flight_time_minutes ?? 0) / 60, 0)
    const lifetimeFumigations = validOperations.filter((operation) => operation.drone_asset_id).length
    const recentFumigations = recentOperations.filter((operation) => operation.drone_asset_id).length
    const recentArea = recentOperations.reduce((sum, operation) => sum + Number(operation.area_ha ?? 0), 0)
    const recentLiters = recentOperations.reduce((sum, operation) => sum + Number(operation.total_liters ?? 0), 0)
    const lifetimeTakeoffs = validOperations.reduce((sum, operation) => sum + Number(operation.takeoff_count ?? 0), 0)
    const recentTakeoffs = recentOperations.reduce((sum, operation) => sum + Number(operation.takeoff_count ?? 0), 0)

    const buildGroups = (keyOf: (operation: ProjectionOperation) => string | null, nameOf: (operation: ProjectionOperation) => string) => {
      const groups = new Map<string, ProjectionGroup>()
      for (const operation of validOperations) {
        const id = keyOf(operation)
        if (!id) continue
        const group = groups.get(id) ?? {
          id,
          name: nameOf(operation),
          currentHours: 0,
          currentFlights: 0,
          currentArea: 0,
          currentLiters: 0,
          averageDailyHours: 0,
          addedHours: 0,
          projectedHours: 0,
          flights: 0,
          projectedFlights: 0,
          area: 0,
          projectedArea: 0,
          liters: 0,
          projectedLiters: 0,
        }
        group.currentHours += (operation.flight_time_minutes ?? 0) / 60
        group.currentFlights += 1
        group.currentArea += Number(operation.area_ha ?? 0)
        group.currentLiters += Number(operation.total_liters ?? 0)
        groups.set(id, group)
      }
      for (const operation of recentOperations) {
        const id = keyOf(operation)
        if (!id) continue
        const group = groups.get(id)
        if (!group) continue
        group.averageDailyHours += (operation.flight_time_minutes ?? 0) / 60
        group.flights += operation.drone_asset_id ? 1 : 0
        group.area += Number(operation.area_ha ?? 0)
        group.liters += Number(operation.total_liters ?? 0)
      }
      return [...groups.values()].map((group) => {
        const dailyHours = averagePerDay(group.averageDailyHours, historyDays)
        const dailyFlights = averagePerDay(group.flights, historyDays)
        const dailyArea = averagePerDay(group.area, historyDays)
        const dailyLiters = averagePerDay(group.liters, historyDays)
        const addedHours = dailyHours * futureDays
        return {
          ...group,
          averageDailyHours: dailyHours,
          addedHours,
          projectedHours: group.currentHours + addedHours,
          projectedFlights: group.currentFlights + dailyFlights * futureDays,
          projectedArea: group.currentArea + dailyArea * futureDays,
          projectedLiters: group.currentLiters + dailyLiters * futureDays,
        }
      }).sort((a, b) => b.projectedHours - a.projectedHours)
    }

    const drones = buildGroups(
      (operation) => operation.drone_asset_id,
      (operation) => operation.drone_name,
    )
    const farms = buildGroups((operation) => operation.farm_id, (operation) => operation.farm_name)
      .sort((a, b) => b.projectedFlights - a.projectedFlights)
    const pilots = buildGroups((operation) => operation.pilot_id, (operation) => operation.pilot_name)
      .sort((a, b) => b.projectedFlights - a.projectedFlights)

    return {
      lifetimeHours,
      averageDailyHours: averagePerDay(recentHours, historyDays),
      addedHours: averagePerDay(recentHours, historyDays) * futureDays,
      projectedHours: lifetimeHours + averagePerDay(recentHours, historyDays) * futureDays,
      lifetimeFumigations,
      averageDailyFumigations: averagePerDay(recentFumigations, historyDays),
      projectedFumigations: lifetimeFumigations + averagePerDay(recentFumigations, historyDays) * futureDays,
      projectedArea: validOperations.reduce((sum, operation) => sum + Number(operation.area_ha ?? 0), 0)
        + averagePerDay(recentArea, historyDays) * futureDays,
      projectedLiters: validOperations.reduce((sum, operation) => sum + Number(operation.total_liters ?? 0), 0)
        + averagePerDay(recentLiters, historyDays) * futureDays,
      lifetimeTakeoffs,
      projectedTakeoffs: lifetimeTakeoffs + averagePerDay(recentTakeoffs, historyDays) * futureDays,
      drones,
      farms,
      pilots,
      recentOperationCount: recentOperations.length,
      historyDaysWithData: new Set(recentOperations.map((operation) => dateKey(new Date(operation.departure_at)))).size,
    }
  }, [historyDays, historyStart, operations, todayDate, futureDays])

  const milestones = Array.from({ length: Math.min(Math.ceil(futureDays / 30), 11) }, (_, index) => (index + 1) * 30)
    .filter((days) => days < futureDays)
  if (futureDays > 0) milestones.push(futureDays)
  const chartBars = [
    { date: todayDate, label: 'Hoy', hours: projection.lifetimeHours },
    ...milestones.map((days) => ({
      date: shiftDateKey(todayDate, days),
      label: new Intl.DateTimeFormat('es-CO', { day: '2-digit', month: 'short', timeZone: 'America/Bogota' })
        .format(new Date(`${shiftDateKey(todayDate, days)}T17:00:00.000Z`)).replace('.', ''),
      hours: projection.lifetimeHours + projection.averageDailyHours * days,
    })),
  ]
  const chartMaximum = Math.max(1, ...chartBars.map((bar) => bar.hours))

  return (
    <div className="projection-page">
      <header className="projection-toolbar">
        <div>
          <strong>Proyecciones de operación</strong>
          <span>Estimaciones lineales basadas en operaciones registradas y días calendario.</span>
        </div>
        <div className="projection-controls">
          <label>
            <span>Historial para tendencia</span>
            <select value={historyDays} onChange={(event) => setHistoryDays(Number(event.target.value))}>
              <option value={30}>Últimos 30 días</option>
              <option value={90}>Últimos 90 días</option>
              <option value={180}>Últimos 180 días</option>
              <option value={365}>Últimos 365 días</option>
            </select>
          </label>
          <label>
            <CalendarDays size={15} />
            <span>Proyectar hasta</span>
            <input type="date" min={shiftDateKey(todayDate, 1)} value={targetDate} onChange={(event) => setTargetDate(event.target.value)} />
          </label>
          <button className="icon-button" type="button" aria-label="Actualizar proyecciones" onClick={onRefresh} disabled={loading}><RefreshCw size={17} /></button>
        </div>
      </header>

      <div className="projection-note">
        <Activity size={15} />
        <span>
          Proyección hasta           <strong>{formatTargetDate(effectiveTargetDate)}</strong>, usando la actividad de los últimos {historyDays} días
          ({projection.historyDaysWithData} días con registros, {projection.recentOperationCount} operaciones).
          Incluye los días sin actividad al calcular el promedio diario. No incluye operaciones canceladas.
        </span>
      </div>

      {loading ? <div className="reports-message">Cargando historial completo para proyecciones…</div> : (
        <>
          <div className="reports-stats projection-stats">
            <article><span><Plane size={17} /></span><div><strong>{formatHours(projection.projectedHours)} h</strong><small>Horas acumuladas proyectadas</small></div></article>
            <article><span><Activity size={17} /></span><div><strong>+{formatHours(projection.addedHours)} h</strong><small>Horas adicionales estimadas</small></div></article>
            <article><span><Sprout size={17} /></span><div><strong>{formatNumber(projection.projectedFumigations, 1)}</strong><small>Fumigaciones acumuladas estimadas</small></div></article>
            <article><span><Sprout size={17} /></span><div><strong>{formatNumber(projection.projectedArea)} ha</strong><small>Área acumulada estimada</small></div></article>
            <article><span><Droplets size={17} /></span><div><strong>{formatNumber(projection.projectedLiters)} L</strong><small>Litros acumulados estimados</small></div></article>
            <article><span><Plane size={17} /></span><div><strong>{formatNumber(projection.projectedTakeoffs, 1)}</strong><small>Despegues acumulados estimados</small></div></article>
          </div>

          <div className="projection-grid">
            <section className="projection-card">
              <header><div><h2>Horas acumuladas por fecha</h2><p>Proyección de la flota según el promedio diario seleccionado.</p></div></header>
              {projection.recentOperationCount === 0 ? (
                <div className="reports-message"><Activity size={20} /><strong>Falta historial para proyectar</strong><span>Registra operaciones dentro del periodo elegido para obtener una estimación.</span></div>
              ) : (
                <div className="projection-chart">
                  {chartBars.map((bar) => (
                    <div className="projection-bar-row" key={bar.date}>
                      <span>{bar.label}</span>
                      <div><i style={{ width: `${(bar.hours / chartMaximum) * 100}%` }} /></div>
                      <strong>{formatHours(bar.hours)} h</strong>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="projection-card">
              <header><div><h2>Ritmo actual de operación</h2><p>Actividad promedio diaria del periodo de referencia.</p></div></header>
              <div className="projection-rate-list">
                <div><span>Horas de vuelo</span><strong>{formatHours(projection.averageDailyHours)} h/día</strong></div>
                <div><span>Fumigaciones</span><strong>{formatNumber(projection.averageDailyFumigations, 2)} /día</strong></div>
                <div><span>Horas registradas a la fecha</span><strong>{formatHours(projection.lifetimeHours)} h</strong></div>
                <div><span>Fumigaciones registradas</span><strong>{formatNumber(projection.lifetimeFumigations, 0)}</strong></div>
                <div><span>Despegues registrados</span><strong>{formatNumber(projection.lifetimeTakeoffs, 0)}</strong></div>
              </div>
            </section>
          </div>

          <div className="projection-grid">
            <ProjectionBreakdown title="Proyección por dron" description="Horas históricas, horas adicionales estimadas y total al horizonte." items={projection.drones} type="drone" />
            <ProjectionBreakdown title="Proyección por finca" description="Fumigaciones, área y litros estimados acumulados por finca." items={projection.farms} type="farm" />
            <ProjectionBreakdown title="Proyección por piloto principal" description="Horas de vuelo y fumigaciones acumuladas estimadas." items={projection.pilots} type="pilot" />
          </div>
        </>
      )}
    </div>
  )
}

function ProjectionBreakdown({
  title,
  description,
  items,
  type,
}: {
  title: string
  description: string
  items: ProjectionGroup[]
  type: 'drone' | 'farm' | 'pilot'
}) {
  return (
    <section className="projection-card projection-breakdown">
      <header><div><h2>{title}</h2><p>{description}</p></div></header>
      {items.length === 0 ? <div className="reports-message">No hay actividad registrada para proyectar.</div> : (
        <div className="reports-table-wrap">
          <table className="reports-table">
            <thead>{type === 'drone'
              ? <tr><th>Dron</th><th>Horas actuales</th><th>Horas proyectadas</th><th>Vuelos proyectados</th></tr>
              : type === 'farm'
                ? <tr><th>Finca</th><th>Fumigaciones proyectadas</th><th>Área proyectada</th><th>Litros proyectados</th></tr>
                : <tr><th>Piloto</th><th>Horas proyectadas</th><th>Fumigaciones</th><th>Área</th></tr>}</thead>
            <tbody>{items.map((item) => type === 'drone' ? (
              <tr key={item.id}>
                <td>{item.name}</td>
                <td>{formatHours(item.currentHours)} h</td>
                <td><strong>{formatHours(item.projectedHours)} h</strong><small>+{formatHours(item.addedHours)} h estimadas</small></td>
                <td>{formatNumber(item.projectedFlights, 1)}</td>
              </tr>
            ) : type === 'farm' ? (
              <tr key={item.id}>
                <td>{item.name}</td>
                <td>{formatNumber(item.projectedFlights, 1)}</td>
                <td>{formatNumber(item.projectedArea)} ha</td>
                <td>{formatNumber(item.projectedLiters)} L</td>
              </tr>
            ) : (
              <tr key={item.id}>
                <td>{item.name}</td>
                <td>{formatHours(item.projectedHours)} h</td>
                <td>{formatNumber(item.projectedFlights, 1)}</td>
                <td>{formatNumber(item.projectedArea)} ha</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  )
}
