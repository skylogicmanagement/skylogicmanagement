import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, AlertTriangle, CalendarDays, Download, Droplets, Gauge, MapPin, Mountain, Plane, RefreshCw, Sprout, Timer, UsersRound, Wind } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { supabase } from '../../lib/supabase'
import { ProjectionsPanel, type ProjectionOperation } from './ProjectionsPanel'
import './reports.css'

const ReportsCharts = lazy(() => import('./ReportsCharts'))

type FlightReportRow = {
  id: string
  drone_asset_id: string
  operation_id: string
  farm_id: string
  logged_at: string
  flight_hours: number
  recorded_by: string
  notes: string | null
}

type ReportFlight = FlightReportRow & {
  drone_name: string
  drone_code: string
  operation_number: number | null
  farm_name: string
  recorded_by_name: string
}

type MaintenanceReportRow = {
  id: string
  asset_id: string
  maintenance_type: string
  status: 'open' | 'in_progress' | 'completed' | 'cancelled'
  performed_at: string
  completed_at: string | null
  technician_user_id: string | null
  external_company: string | null
  external_technician: string | null
  diagnosis: string | null
  outcome: string | null
  cost: number | null
}

type ReportMaintenance = MaintenanceReportRow & {
  asset_name: string
  asset_code: string
  maintenance_type_name: string
  technician_name: string
}

type OperationActivityRow = {
  id: string
  operation_number: number
  status: string
  farm_id: string
  operator_user_id: string | null
  departure_at: string | null
  returned_at: string | null
  operation_ended_at: string | null
  task_type: string | null
  drone_asset_id: string | null
  pilot_id: string | null
  takeoff_count: number | null
  flight_time_minutes: number | null
  flight_time_seconds: number | null
  total_liters: number | null
  mixture: string | null
  area_ha: number | null
  area_mu: number | null
  total_amount: number | null
  amount_unit: string | null
  usage_per_mu: number | null
  speed_ms: number | null
  average_altitude_m: number | null
  supervisor_name: string | null
  equipper_name: string | null
}

type OperationFlightSegmentRow = {
  id: string
  operation_id: string
  drone_asset_id: string | null
  pilot_id: string | null
  started_at: string
  flight_time_seconds: number
  task_type: string | null
  area_mu: number | null
  total_amount: number | null
  amount_unit: string | null
  usage_per_mu: number | null
  battery_serial_number: string | null
  battery_start_level: number | null
  battery_end_level: number | null
  speed_ms: number | null
  height_m: number | null
  row_spacing: number | null
  body_code: string | null
  plot_id: string | null
}

type ReportActivity = OperationActivityRow & {
  departure_at: string
  farm_name: string
  drone_names: string[]
  pilot_ids: string[]
  pilot_names: string[]
  flight_minutes: number
  operation_duration_minutes: number | null
  is_fumigation: boolean
  flight_segments: OperationFlightSegmentRow[]
  total_area_mu: number | null
  total_applied_amount: number | null
  amount_unit_label: string | null
  average_usage_per_mu: number | null
  average_speed_ms: number | null
  average_height_m: number | null
  average_row_spacing: number | null
  average_battery_start_level: number | null
  average_battery_end_level: number | null
  low_battery_segment_count: number
  battery_serial_numbers: string[]
  body_codes: string[]
  plot_ids: string[]
}

type ReportType = 'flights' | 'maintenance' | 'operations'
type TrendMetric = 'primary' | 'secondary'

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

function dateLabel(value: string) {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    day: '2-digit',
    month: 'short',
  }).format(new Date(`${value}T17:00:00.000Z`)).replace('.', '')
}

function shiftDateKey(value: string, days: number) {
  const date = new Date(`${value}T12:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function chunks<T>(values: T[], size: number) {
  const result: T[][] = []
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size))
  }
  return result
}

function formatHours(value: number) {
  return new Intl.NumberFormat('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
}

function formatNumber(value: number, maximumFractionDigits = 1) {
  return new Intl.NumberFormat('es-CO', { maximumFractionDigits }).format(value)
}

function formatMinutes(value: number) {
  return `${Math.floor(value / 60)} h ${value % 60} min`
}

function elapsedMinutes(start: string | null, end: string | null) {
  if (!start || !end) return null
  const minutes = Math.floor((Date.parse(end) - Date.parse(start)) / 60_000)
  return Number.isFinite(minutes) && minutes >= 0 ? minutes : null
}

function average(values: Array<number | null>) {
  const present = values.filter((value): value is number => value !== null && Number.isFinite(value))
  return present.length ? present.reduce((sum, value) => sum + value, 0) / present.length : null
}

function sumPresent(values: Array<number | null>) {
  const present = values.filter((value): value is number => value !== null && Number.isFinite(value))
  return present.length ? present.reduce((sum, value) => sum + value, 0) : null
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(value)
}

function maintenanceStatusLabel(status: MaintenanceReportRow['status'] | '') {
  if (!status) return 'Todos'
  if (status === 'completed') return 'Finalizado'
  if (status === 'cancelled') return 'Cancelado'
  if (status === 'in_progress') return 'En progreso'
  return 'Abierto'
}

function isMaintenanceStatus(status: string): status is MaintenanceReportRow['status'] {
  return status === 'open' || status === 'in_progress' || status === 'completed' || status === 'cancelled'
}

export function ReportsPage() {
  const reduceMotion = useReducedMotion()
  const [orgId, setOrgId] = useState('')
  const [canRead, setCanRead] = useState(false)
  const [permissionChecked, setPermissionChecked] = useState(false)
  const [loading, setLoading] = useState(true)
  const [exportingPdf, setExportingPdf] = useState(false)
  const [error, setError] = useState('')
  const [flights, setFlights] = useState<ReportFlight[]>([])
  const [maintenanceRecords, setMaintenanceRecords] = useState<ReportMaintenance[]>([])
  const [activityOperations, setActivityOperations] = useState<ReportActivity[]>([])
  const [projectionOperations, setProjectionOperations] = useState<ProjectionOperation[]>([])
  const [projectionLoading, setProjectionLoading] = useState(false)
  const [todayDate] = useState(() => dateKey(new Date()))
  const [startDate, setStartDate] = useState(todayDate)
  const [endDate, setEndDate] = useState(todayDate)
  const [selectedDrone, setSelectedDrone] = useState('')
  const [selectedFarm, setSelectedFarm] = useState('')
  const [selectedPilot, setSelectedPilot] = useState('')
  const [reportType, setReportType] = useState<ReportType>('flights')
  const [activeView, setActiveView] = useState<'reports' | 'projections'>('reports')
  const [maintenanceStatus, setMaintenanceStatus] = useState<MaintenanceReportRow['status'] | ''>('')
  const [trendMetric, setTrendMetric] = useState<TrendMetric>('primary')

  const loadReport = useCallback(async () => {
    if (!supabase) return
    const client = supabase
    setError('')
    setLoading(true)
    if (!orgId) {
      const { data: authData, error: authError } = await supabase.auth.getUser()
      if (authError || !authData.user) {
        setError(authError?.message ?? 'No se encontró la sesión activa.')
        setLoading(false)
        return
      }
      const { data: membership, error: membershipError } = await supabase.from('memberships')
        .select('org_id')
        .eq('user_id', authData.user.id)
        .eq('active', true)
        .limit(1)
        .maybeSingle()
      if (membershipError || !membership) {
        setError(membershipError?.message ?? 'Tu cuenta no tiene una membresía activa.')
        setLoading(false)
        return
      }
      setOrgId(membership.org_id)
      const { data: permission, error: permissionError } = await supabase.rpc('has_org_permission', {
        target_org: membership.org_id,
        permission: 'reports.read',
      })
      if (permissionError) {
        setError(permissionError.message)
      } else {
        setCanRead(permission === true)
        if (permission === true) {
          const { data: firstOperation, error: firstOperationError } = await supabase.from('operations')
            .select('departure_at')
            .eq('org_id', membership.org_id)
            .not('departure_at', 'is', null)
            .order('departure_at', { ascending: true })
            .limit(1)
            .maybeSingle()
          if (firstOperationError) {
            setError(firstOperationError.message)
          } else {
            setStartDate(firstOperation?.departure_at ? dateKey(new Date(firstOperation.departure_at)) : todayDate)
          }
        }
      }
      setPermissionChecked(true)
      setLoading(false)
      return
    }

    if (!canRead) {
      setLoading(false)
      return
    }
    if (!startDate || !endDate || startDate > endDate) {
      setError('Selecciona un rango de fechas válido.')
      setLoading(false)
      return
    }

    const start = new Date(`${startDate}T05:00:00.000Z`)
    const end = new Date(`${shiftDateKey(endDate, 1)}T05:00:00.000Z`)
    const rows: FlightReportRow[] = []
    let offset = 0
    while (true) {
      const { data, error: flightError } = await supabase.from('flight_logs')
        .select('id, drone_asset_id, operation_id, farm_id, logged_at, flight_hours, recorded_by, notes')
        .eq('org_id', orgId)
        .gte('logged_at', start.toISOString())
        .lt('logged_at', end.toISOString())
        .order('logged_at', { ascending: false })
        .range(offset, offset + 999)
      if (flightError) {
        setError(flightError.message)
        setLoading(false)
        return
      }
      rows.push(...(data ?? []))
      if (!data || data.length < 1000) break
      offset += 1000
    }

    const maintenanceRows: MaintenanceReportRow[] = []
    offset = 0
    while (true) {
      const { data, error: maintenanceError } = await supabase.from('maintenance_records')
        .select('id, asset_id, maintenance_type, status, performed_at, completed_at, technician_user_id, external_company, external_technician, diagnosis, outcome, cost')
        .eq('org_id', orgId)
        .gte('performed_at', start.toISOString())
        .lt('performed_at', end.toISOString())
        .order('performed_at', { ascending: false })
        .range(offset, offset + 999)
      if (maintenanceError) {
        setError(maintenanceError.message)
        setLoading(false)
        return
      }
      maintenanceRows.push(...(data ?? []))
      if (!data || data.length < 1000) break
      offset += 1000
    }

    const activityRows: OperationActivityRow[] = []
    offset = 0
    while (true) {
      const { data, error: operationError } = await supabase.from('operations')
        .select('id, operation_number, status, farm_id, operator_user_id, departure_at, returned_at, operation_ended_at, task_type, drone_asset_id, pilot_id, takeoff_count, flight_time_minutes, flight_time_seconds, total_liters, mixture, area_ha, area_mu, total_amount, amount_unit, usage_per_mu, speed_ms, average_altitude_m, supervisor_name, equipper_name')
        .eq('org_id', orgId)
        .gte('departure_at', start.toISOString())
        .lt('departure_at', end.toISOString())
        .order('departure_at', { ascending: false })
        .range(offset, offset + 999)
      if (operationError) {
        setError(operationError.message)
        setLoading(false)
        return
      }
      activityRows.push(...(data ?? []))
      if (!data || data.length < 1000) break
      offset += 1000
    }

    const droneIds = [...new Set(rows.map((row) => row.drone_asset_id))]
    const operationIds = [...new Set([
      ...rows.map((row) => row.operation_id),
      ...activityRows.map((row) => row.id),
    ])]
    const operationAssetsResult = operationIds.length
      ? await supabase.from('operation_assets')
        .select('operation_id, asset_id, pilot_id')
        .eq('org_id', orgId)
        .in('operation_id', operationIds)
      : { data: [], error: null }
    if (operationAssetsResult.error) {
      setError(operationAssetsResult.error.message)
      setLoading(false)
      return
    }
    const operationAssetRows = operationAssetsResult.data ?? []
    const segmentResults = await Promise.all(chunks(operationIds, 100).map((operationIdChunk) =>
      client.from('operation_flight_segments')
        .select('id, operation_id, drone_asset_id, pilot_id, started_at, flight_time_seconds, task_type, area_mu, total_amount, amount_unit, usage_per_mu, battery_serial_number, battery_start_level, battery_end_level, speed_ms, height_m, row_spacing, body_code, plot_id')
        .eq('org_id', orgId)
        .in('operation_id', operationIdChunk),
    ))
    const segmentError = segmentResults.find((result) => result.error)?.error
    if (segmentError) {
      setError(segmentError.message)
      setLoading(false)
      return
    }
    const segmentRows = segmentResults.flatMap((result) => result.data ?? []) as OperationFlightSegmentRow[]
    const operationAssetIds = [...new Set([
      ...activityRows.map((row) => row.drone_asset_id).filter((id): id is string => Boolean(id)),
      ...operationAssetRows.map((row) => row.asset_id),
      ...segmentRows.map((segment) => segment.drone_asset_id).filter((id): id is string => Boolean(id)),
    ])]
    const operationPilotIds = [...new Set([
      ...activityRows.map((row) => row.pilot_id).filter((id): id is string => Boolean(id)),
      ...operationAssetRows.map((row) => row.pilot_id).filter((id): id is string => Boolean(id)),
      ...segmentRows.map((segment) => segment.pilot_id).filter((id): id is string => Boolean(id)),
    ])]
    const assetIds = [...new Set([...droneIds, ...maintenanceRows.map((row) => row.asset_id), ...operationAssetIds])]
    const farmIds = [...new Set([...rows.map((row) => row.farm_id), ...activityRows.map((row) => row.farm_id)])]
    const userIds = [...new Set([
      ...rows.map((row) => row.recorded_by),
      ...maintenanceRows.flatMap((row) => row.technician_user_id ? [row.technician_user_id] : []),
      ...activityRows.flatMap((row) => row.operator_user_id ? [row.operator_user_id] : []),
    ])]
    const [assetsResult, operationsResult, farmsResult, profilesResult, typesResult] = await Promise.all([
      assetIds.length
        ? supabase.from('assets').select('id, name, internal_code, asset_type_code').eq('org_id', orgId).in('id', assetIds)
        : Promise.resolve({ data: [], error: null }),
      operationIds.length
        ? supabase.from('operations').select('id, operation_number').eq('org_id', orgId).in('id', operationIds)
        : Promise.resolve({ data: [], error: null }),
      farmIds.length
        ? supabase.from('farms').select('id, name').eq('org_id', orgId).in('id', farmIds)
        : Promise.resolve({ data: [], error: null }),
      userIds.length
        ? supabase.from('user_profiles').select('user_id, display_name').eq('org_id', orgId).in('user_id', userIds)
        : Promise.resolve({ data: [], error: null }),
      supabase.from('maintenance_types').select('code, name').eq('org_id', orgId),
    ])
    const pilotsResult = operationPilotIds.length
      ? await supabase.from('pilots').select('id, full_name').eq('org_id', orgId).in('id', operationPilotIds)
      : { data: [], error: null }
    const lookupError = assetsResult.error ?? operationsResult.error ?? farmsResult.error ?? profilesResult.error ?? typesResult.error ?? pilotsResult.error
    if (lookupError) {
      setError(lookupError.message)
      setLoading(false)
      return
    }
    const assets = new Map((assetsResult.data ?? []).map((row) => [row.id, row]))
    const operations = new Map((operationsResult.data ?? []).map((row) => [row.id, row.operation_number]))
    const farms = new Map((farmsResult.data ?? []).map((row) => [row.id, row.name]))
    const profiles = new Map((profilesResult.data ?? []).map((row) => [row.user_id, row.display_name]))
    const maintenanceTypes = new Map((typesResult.data ?? []).map((row) => [row.code, row.name]))
    const pilots = new Map((pilotsResult.data ?? []).map((row) => [row.id, row.full_name]))
    const operationAssets = new Map<string, typeof operationAssetRows>()
    for (const asset of operationAssetRows) {
      const current = operationAssets.get(asset.operation_id) ?? []
      current.push(asset)
      operationAssets.set(asset.operation_id, current)
    }
    const segmentsByOperation = new Map<string, OperationFlightSegmentRow[]>()
    for (const segment of segmentRows) {
      const current = segmentsByOperation.get(segment.operation_id) ?? []
      current.push(segment)
      segmentsByOperation.set(segment.operation_id, current)
    }
    const operationFlightRows: FlightReportRow[] = activityRows.flatMap((row) => {
      const segments = segmentsByOperation.get(row.id) ?? []
      if (segments.length) {
        return segments.flatMap((segment) => segment.drone_asset_id ? [{
          id: `segment-${segment.id}`,
          drone_asset_id: segment.drone_asset_id,
          operation_id: row.id,
          farm_id: row.farm_id,
          logged_at: segment.started_at,
          flight_hours: segment.flight_time_seconds / 3600,
          recorded_by: row.operator_user_id ?? '',
          notes: null,
        }] : [])
      }
      const flightHours = row.flight_time_seconds === null
        ? row.flight_time_minutes === null ? null : row.flight_time_minutes / 60
        : row.flight_time_seconds / 3600
      if (flightHours === null || !row.drone_asset_id || !row.departure_at) return []
      return [{
        id: `operation-${row.id}`,
        drone_asset_id: row.drone_asset_id,
        operation_id: row.id,
        farm_id: row.farm_id,
        logged_at: row.departure_at,
        flight_hours: flightHours,
        recorded_by: row.operator_user_id ?? '',
        notes: null,
      }]
    })
    const flightRows = operationFlightRows
    setFlights(flightRows.map((row) => {
      const drone = assets.get(row.drone_asset_id)
      return {
        ...row,
        drone_name: drone?.name ?? 'Dron',
        drone_code: drone?.internal_code ?? '',
        operation_number: operations.get(row.operation_id) ?? null,
        farm_name: farms.get(row.farm_id) ?? 'Finca',
        recorded_by_name: profiles.get(row.recorded_by) ?? (row.recorded_by ? 'Usuario' : 'Operación registrada'),
      }
    }))
    setMaintenanceRecords(maintenanceRows.map((row) => {
      const asset = assets.get(row.asset_id)
      return {
        ...row,
        asset_name: asset?.name ?? 'Activo',
        asset_code: asset?.internal_code ?? '',
        maintenance_type_name: maintenanceTypes.get(row.maintenance_type) ?? row.maintenance_type,
        technician_name: row.technician_user_id
          ? profiles.get(row.technician_user_id) ?? 'Usuario'
          : row.external_technician ?? row.external_company ?? 'Sin asignar',
      }
    }))
    setActivityOperations(activityRows.flatMap((row): ReportActivity[] => {
      if (!row.departure_at) return []
      const relatedAssets = operationAssets.get(row.id) ?? []
      const flightSegments = segmentsByOperation.get(row.id) ?? []
      const droneAssetIds = [...new Set([
        ...(row.drone_asset_id ? [row.drone_asset_id] : []),
        ...flightSegments
          .map(({ drone_asset_id }) => drone_asset_id)
          .filter((id): id is string => Boolean(id)),
        ...relatedAssets
          .filter((asset) => assets.get(asset.asset_id)?.asset_type_code === 'drone')
          .map(({ asset_id }) => asset_id),
      ])]
      const pilotIds = [...new Set([
        ...(row.pilot_id ? [row.pilot_id] : []),
        ...flightSegments
          .map(({ pilot_id }) => pilot_id)
          .filter((id): id is string => Boolean(id)),
        ...relatedAssets.map(({ pilot_id }) => pilot_id).filter((id): id is string => Boolean(id)),
      ])]
      return [{
        ...row,
        departure_at: row.departure_at,
        farm_name: farms.get(row.farm_id) ?? 'Finca',
        drone_names: droneAssetIds.map((id) => assets.get(id)?.name ?? 'Dron'),
        pilot_ids: pilotIds,
        pilot_names: pilotIds.map((id) => pilots.get(id) ?? 'Piloto'),
        flight_minutes: flightSegments.length
          ? Math.floor(flightSegments.reduce((total, segment) => total + segment.flight_time_seconds, 0) / 60)
          : row.flight_time_minutes ?? 0,
        operation_duration_minutes: elapsedMinutes(row.departure_at, row.operation_ended_at ?? row.returned_at),
        is_fumigation: (droneAssetIds.length > 0 || /spray|fumig/i.test(row.task_type ?? '')) && row.status !== 'cancelled',
        flight_segments: flightSegments,
        total_area_mu: sumPresent(flightSegments.map((segment) => segment.area_mu)) ?? row.area_mu,
        total_applied_amount: sumPresent(flightSegments.map((segment) => segment.total_amount)) ?? row.total_amount,
        amount_unit_label: [...new Set(flightSegments.flatMap((segment) => segment.amount_unit ? [segment.amount_unit] : []))].join(', ')
          || row.amount_unit
          || (row.total_amount !== null ? 'L/Kg' : null),
        average_usage_per_mu: average(flightSegments.map((segment) => segment.usage_per_mu)) ?? row.usage_per_mu,
        average_speed_ms: average(flightSegments.map((segment) => segment.speed_ms)) ?? row.speed_ms,
        average_height_m: average(flightSegments.map((segment) => segment.height_m)) ?? row.average_altitude_m,
        average_row_spacing: average(flightSegments.map((segment) => segment.row_spacing)),
        average_battery_start_level: average(flightSegments.map((segment) => segment.battery_start_level)),
        average_battery_end_level: average(flightSegments.map((segment) => segment.battery_end_level)),
        low_battery_segment_count: flightSegments.filter((segment) =>
          segment.battery_end_level !== null && segment.battery_end_level < 20,
        ).length,
        battery_serial_numbers: [...new Set(flightSegments.flatMap((segment) =>
          segment.battery_serial_number ? [segment.battery_serial_number] : [],
        ))],
        body_codes: [...new Set(flightSegments.flatMap((segment) => segment.body_code ? [segment.body_code] : []))],
        plot_ids: [...new Set(flightSegments.flatMap((segment) => segment.plot_id ? [segment.plot_id] : []))],
      }]
    }))
    setLoading(false)
  }, [canRead, endDate, orgId, startDate, todayDate])

  const loadProjectionHistory = useCallback(async () => {
    if (!supabase || !orgId) return
    const client = supabase
    setProjectionLoading(true)
    const operationRows: Array<{
      id: string
      status: string
      farm_id: string
      departure_at: string
      drone_asset_id: string | null
      pilot_id: string | null
      flight_time_minutes: number | null
      area_ha: number | null
      total_liters: number | null
      takeoff_count: number | null
    }> = []
    let offset = 0
    while (true) {
      const { data, error: operationError } = await client.from('operations')
        .select('id, status, farm_id, departure_at, drone_asset_id, pilot_id, flight_time_minutes, area_ha, total_liters, takeoff_count')
        .eq('org_id', orgId)
        .neq('status', 'cancelled')
        .not('departure_at', 'is', null)
        .lt('departure_at', new Date(`${shiftDateKey(todayDate, 1)}T05:00:00.000Z`).toISOString())
        .order('departure_at')
        .order('id')
        .range(offset, offset + 999)
      if (operationError) {
        setError(`No se pudo cargar el historial para proyecciones: ${operationError.message}`)
        setProjectionLoading(false)
        return
      }
      operationRows.push(...(data ?? []))
      if (!data || data.length < 1000) break
      offset += 1000
    }

    const droneIds = [...new Set(operationRows.flatMap((operation) => operation.drone_asset_id ? [operation.drone_asset_id] : []))]
    const farmIds = [...new Set(operationRows.map((operation) => operation.farm_id))]
    const pilotIds = [...new Set(operationRows.flatMap((operation) => operation.pilot_id ? [operation.pilot_id] : []))]
    const [assetBatches, farmBatches, pilotBatches] = await Promise.all([
      Promise.all(chunks(droneIds, 100).map((ids) =>
        client.from('assets').select('id, name').eq('org_id', orgId).in('id', ids))),
      Promise.all(chunks(farmIds, 100).map((ids) =>
        client.from('farms').select('id, name').eq('org_id', orgId).in('id', ids))),
      Promise.all(chunks(pilotIds, 100).map((ids) =>
        client.from('pilots').select('id, full_name').eq('org_id', orgId).in('id', ids))),
    ])
    const lookupError = assetBatches.find((batch) => batch.error)?.error
      ?? farmBatches.find((batch) => batch.error)?.error
      ?? pilotBatches.find((batch) => batch.error)?.error
    if (lookupError) {
      setError(`No se pudieron cargar los nombres para proyecciones: ${lookupError.message}`)
      setProjectionLoading(false)
      return
    }
    const droneNames = new Map(assetBatches.flatMap((batch) => batch.data ?? []).map((asset) => [asset.id, asset.name]))
    const farmNames = new Map(farmBatches.flatMap((batch) => batch.data ?? []).map((farm) => [farm.id, farm.name]))
    const pilotNames = new Map(pilotBatches.flatMap((batch) => batch.data ?? []).map((pilot) => [pilot.id, pilot.full_name]))
    setProjectionOperations(operationRows.map((operation) => ({
      ...operation,
      farm_name: farmNames.get(operation.farm_id) ?? 'Finca',
      drone_name: operation.drone_asset_id ? droneNames.get(operation.drone_asset_id) ?? 'Dron' : 'Sin dron',
      pilot_name: operation.pilot_id ? pilotNames.get(operation.pilot_id) ?? 'Piloto' : 'Sin piloto',
    })))
    setProjectionLoading(false)
  }, [orgId, todayDate])

  useEffect(() => {
    if (!canRead || !orgId) return
    const task = window.setTimeout(() => void loadProjectionHistory(), 0)
    return () => window.clearTimeout(task)
  }, [canRead, loadProjectionHistory, orgId])

  useEffect(() => {
    const task = window.setTimeout(() => void loadReport(), 0)
    return () => window.clearTimeout(task)
  }, [loadReport])

  const filteredFlights = useMemo(() => selectedDrone
    ? flights.filter((flight) => flight.drone_asset_id === selectedDrone)
    : flights, [flights, selectedDrone])
  const filteredMaintenance = useMemo(() => maintenanceRecords.filter((record) =>
    !maintenanceStatus || record.status === maintenanceStatus,
  ), [maintenanceRecords, maintenanceStatus])
  const filteredActivityOperations = useMemo(() => activityOperations.filter((operation) =>
    (!selectedFarm || operation.farm_id === selectedFarm)
      && (!selectedPilot || operation.pilot_ids.includes(selectedPilot)),
  ), [activityOperations, selectedFarm, selectedPilot])
  const fumigations = filteredActivityOperations.filter((operation) => operation.is_fumigation)
  const trendConfig = reportType === 'flights'
    ? trendMetric === 'primary'
      ? { title: 'Horas voladas', unit: 'h', color: '#41c7b2' }
      : { title: 'Vuelos registrados', unit: 'vuelos', color: '#7585ff' }
    : reportType === 'operations'
      ? trendMetric === 'primary'
        ? { title: 'Área fumigada', unit: 'ha', color: '#41c7b2' }
        : { title: 'Cantidad aplicada', unit: 'L/Kg', color: '#4c9dff' }
      : trendMetric === 'primary'
        ? { title: 'Intervenciones', unit: 'registros', color: '#ffb454' }
        : { title: 'Costo registrado', unit: 'COP', color: '#b28cff' }
  const trendData = useMemo(() => {
    const points = new Map<string, { day: string; label: string; value: number; records: number }>()
    const addValue = (timestamp: string, value: number) => {
      const day = dateKey(new Date(timestamp))
      const point = points.get(day) ?? { day, label: dateLabel(day), value: 0, records: 0 }
      point.value += value
      point.records += 1
      points.set(day, point)
    }
    if (reportType === 'flights') {
      filteredFlights.forEach((flight) => addValue(flight.logged_at, trendMetric === 'primary' ? Number(flight.flight_hours) : 1))
    } else if (reportType === 'operations') {
      fumigations.forEach((operation) => addValue(
        operation.departure_at,
        trendMetric === 'primary' ? Number(operation.area_ha ?? 0) : Number(operation.total_applied_amount ?? 0),
      ))
    } else {
      filteredMaintenance.forEach((record) => addValue(
        record.performed_at,
        trendMetric === 'primary' ? 1 : Number(record.cost ?? 0),
      ))
    }
    return [...points.values()].sort((a, b) => a.day.localeCompare(b.day))
  }, [filteredFlights, filteredMaintenance, fumigations, reportType, trendMetric])
  const flightDroneTotals = useMemo(() => {
    const totals = new Map<string, { id: string; name: string; hours: number; flights: number }>()
    for (const flight of filteredFlights) {
      const item = totals.get(flight.drone_asset_id) ?? { id: flight.drone_asset_id, name: flight.drone_name, hours: 0, flights: 0 }
      item.hours += Number(flight.flight_hours)
      item.flights += 1
      totals.set(flight.drone_asset_id, item)
    }
    return [...totals.values()].sort((a, b) => b.hours - a.hours).slice(0, 6)
  }, [filteredFlights])
  const maintenanceTypeTotals = useMemo(() => {
    const totals = new Map<string, { name: string; records: number; cost: number }>()
    for (const record of filteredMaintenance) {
      const item = totals.get(record.maintenance_type_name) ?? { name: record.maintenance_type_name, records: 0, cost: 0 }
      item.records += 1
      item.cost += Number(record.cost ?? 0)
      totals.set(record.maintenance_type_name, item)
    }
    return [...totals.values()].sort((a, b) => b.records - a.records).slice(0, 6)
  }, [filteredMaintenance])
  const activityTotals = useMemo(() => {
    const area = fumigations.reduce((sum, operation) => sum + Number(operation.area_ha ?? 0), 0)
    const liters = fumigations.reduce((sum, operation) => sum + Number(operation.total_liters ?? 0), 0)
    const flightMinutes = fumigations.reduce((sum, operation) => sum + operation.flight_minutes, 0)
    const operationMinutes = fumigations.reduce((sum, operation) => sum + Number(operation.operation_duration_minutes ?? 0), 0)
    const takeoffs = fumigations.reduce((sum, operation) => sum + Number(operation.takeoff_count ?? 0), 0)
    const pilotIds = new Set(fumigations.flatMap((operation) => operation.pilot_ids))
    const farmIds = new Set(fumigations.map((operation) => operation.farm_id))
    const flightSegments = fumigations.flatMap((operation) => operation.flight_segments)
    const operationsWithoutSegments = fumigations.filter((operation) => operation.flight_segments.length === 0)
    const amountTotalsByUnit = new Map<string, number>()
    for (const operation of fumigations) {
      if (operation.total_applied_amount === null) continue
      const unit = operation.amount_unit_label ?? 'L/Kg'
      amountTotalsByUnit.set(unit, (amountTotalsByUnit.get(unit) ?? 0) + operation.total_applied_amount)
    }
    const bodyCodes = new Set(fumigations.flatMap((operation) => operation.body_codes))
    const plotIds = new Set(fumigations.flatMap((operation) => operation.plot_ids))
    const batterySerialNumbers = new Set(fumigations.flatMap((operation) => operation.battery_serial_numbers))
    return {
      area,
      liters,
      areaMu: sumPresent(fumigations.map((operation) => operation.total_area_mu)),
      amountTotalsByUnit: [...amountTotalsByUnit.entries()],
      flightMinutes,
      operationMinutes,
      takeoffs,
      pilotCount: pilotIds.size,
      farmCount: farmIds.size,
      flightSegmentCount: flightSegments.length,
      averageUsagePerMu: average([
        ...flightSegments.map((segment) => segment.usage_per_mu),
        ...operationsWithoutSegments.map((operation) => operation.usage_per_mu),
      ]),
      speed: average([
        ...flightSegments.map((segment) => segment.speed_ms),
        ...operationsWithoutSegments.map((operation) => operation.speed_ms),
      ]),
      altitude: average([
        ...flightSegments.map((segment) => segment.height_m),
        ...operationsWithoutSegments.map((operation) => operation.average_altitude_m),
      ]),
      rowSpacing: average(flightSegments.map((segment) => segment.row_spacing)),
      batteryStartLevel: average(flightSegments.map((segment) => segment.battery_start_level)),
      batteryEndLevel: average(flightSegments.map((segment) => segment.battery_end_level)),
      lowBatterySegments: flightSegments.filter((segment) =>
        segment.battery_end_level !== null && segment.battery_end_level < 20,
      ).length,
      batteryCount: batterySerialNumbers.size,
      bodyCodeCount: bodyCodes.size,
      plotCount: plotIds.size,
    }
  }, [fumigations])
  const activityRankings = useMemo(() => {
    const farms = new Map<string, { name: string; operations: number; area: number; areaMu: number; liters: number; amounts: Map<string, number>; pilots: Set<string> }>()
    const pilots = new Map<string, { name: string; operations: number; area: number; areaMu: number; farms: Set<string> }>()
    for (const operation of fumigations) {
      const farm = farms.get(operation.farm_id) ?? {
        name: operation.farm_name,
        operations: 0,
        area: 0,
        areaMu: 0,
        liters: 0,
        amounts: new Map<string, number>(),
        pilots: new Set<string>(),
      }
      farm.operations += 1
      farm.area += Number(operation.area_ha ?? 0)
      farm.areaMu += Number(operation.total_area_mu ?? 0)
      farm.liters += Number(operation.total_liters ?? 0)
      if (operation.total_applied_amount !== null) {
        const unit = operation.amount_unit_label ?? 'L/Kg'
        farm.amounts.set(unit, (farm.amounts.get(unit) ?? 0) + operation.total_applied_amount)
      }
      operation.pilot_ids.forEach((id) => farm.pilots.add(id))
      farms.set(operation.farm_id, farm)

      for (const [index, id] of operation.pilot_ids.entries()) {
        const pilot = pilots.get(id) ?? {
          name: operation.pilot_names[index] ?? 'Piloto',
          operations: 0,
          area: 0,
          areaMu: 0,
          farms: new Set<string>(),
        }
        pilot.operations += 1
        pilot.area += Number(operation.area_ha ?? 0)
        pilot.areaMu += Number(operation.total_area_mu ?? 0)
        pilot.farms.add(operation.farm_id)
        pilots.set(id, pilot)
      }
    }
    return {
      farms: [...farms.entries()]
        .map(([id, value]) => ({ id, ...value }))
        .sort((a, b) => b.operations - a.operations || b.area - a.area)
        .slice(0, 5),
      pilots: [...pilots.entries()]
        .map(([id, value]) => ({ id, ...value }))
        .sort((a, b) => b.farms.size - a.farms.size || b.operations - a.operations)
        .slice(0, 5),
    }
  }, [fumigations])
  const activityFarmOptions = [...new Map(activityOperations.map((operation) => [
    operation.farm_id,
    operation.farm_name,
  ])).entries()].map(([id, name]) => ({ id, name }))
  const activityPilotOptions = [...new Map(activityOperations.flatMap((operation) =>
    operation.pilot_ids.map((id, index) => [id, operation.pilot_names[index]] as const),
  )).entries()].map(([id, name]) => ({ id, name }))
  const totalHours = filteredFlights.reduce((sum, flight) => sum + Number(flight.flight_hours), 0)
  const maintenanceCost = filteredMaintenance.reduce((sum, record) => sum + Number(record.cost ?? 0), 0)
  const openMaintenanceCount = filteredMaintenance.filter((record) => record.status === 'open' || record.status === 'in_progress').length
  const completedMaintenanceCount = filteredMaintenance.filter((record) => record.status === 'completed').length
  const dronesUsed = new Set(filteredFlights.map((flight) => flight.drone_asset_id)).size
  const farmsVisited = new Set(filteredFlights.map((flight) => flight.farm_id)).size
  const droneOptions = [...new Map(flights.map((flight) => [flight.drone_asset_id, {
    id: flight.drone_asset_id,
    name: flight.drone_name,
    code: flight.drone_code,
  }])).values()]

  async function exportReportPdf() {
    setExportingPdf(true)
    setError('')
    try {
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ])
      const generatedAt = new Intl.DateTimeFormat('es-CO', {
        dateStyle: 'long',
        timeStyle: 'short',
      }).format(new Date())
      const filterLabels = reportType === 'flights'
        ? [`Dron: ${droneOptions.find((drone) => drone.id === selectedDrone)?.name ?? 'Todos'}`]
        : reportType === 'maintenance'
          ? [`Estado: ${maintenanceStatusLabel(maintenanceStatus)}`]
          : [
            `Finca: ${activityFarmOptions.find((farm) => farm.id === selectedFarm)?.name ?? 'Todas'}`,
            `Piloto: ${activityPilotOptions.find((pilot) => pilot.id === selectedPilot)?.name ?? 'Todos'}`,
          ]
      const metrics = reportType === 'flights'
        ? [
          { label: 'Registros de vuelo', value: String(filteredFlights.length) },
          { label: 'Horas de vuelo', value: `${formatHours(totalHours)} h` },
          { label: 'Drones utilizados', value: String(dronesUsed) },
          { label: 'Fincas atendidas', value: String(farmsVisited) },
        ]
        : reportType === 'maintenance'
          ? [
            { label: 'Intervenciones', value: String(filteredMaintenance.length) },
            { label: 'Abiertas o en progreso', value: String(openMaintenanceCount) },
            { label: 'Finalizadas', value: String(completedMaintenanceCount) },
            { label: 'Costo registrado', value: formatCurrency(maintenanceCost) },
          ]
          : [
            { label: 'Operaciones', value: String(filteredActivityOperations.length) },
            { label: 'Fincas atendidas', value: String(activityTotals.farmCount) },
            { label: 'Área aplicada', value: `${formatNumber(activityTotals.area)} ha · ${activityTotals.areaMu === null ? '—' : `${formatNumber(activityTotals.areaMu)} Mu`}` },
            { label: 'Cantidad aplicada', value: activityTotals.amountTotalsByUnit.map(([unit, amount]) => `${formatNumber(amount)} ${unit}`).join(' · ') || '—' },
          ]
      const table = reportType === 'operations'
        ? {
          headers: ['Fecha', 'Operación', 'Finca', 'Tipo', 'Pilotos', 'Drones', 'Tramos', 'Vuelo', 'Área Mu', 'Cantidad', 'Uso/Mu', 'Vel. m/s', 'Altura m', 'Row spacing', 'Bat. inicio %', 'Bat. fin %', 'Alertas', 'Baterías', 'Body Codes', 'Plots'],
          rows: filteredActivityOperations.map((operation) => [
            formatDate(operation.departure_at),
            `#${operation.operation_number}`,
            operation.farm_name,
            operation.task_type || '—',
            operation.pilot_names.join(', ') || '—',
            operation.drone_names.join(', ') || '—',
            String(operation.flight_segments.length),
            formatMinutes(operation.flight_minutes),
            operation.total_area_mu === null ? '—' : `${formatNumber(operation.total_area_mu)} Mu`,
            operation.total_applied_amount === null ? '—' : `${formatNumber(operation.total_applied_amount)} ${operation.amount_unit_label ?? 'L/Kg'}`,
            operation.average_usage_per_mu === null ? '—' : formatNumber(operation.average_usage_per_mu, 2),
            operation.average_speed_ms === null ? '—' : `${formatNumber(operation.average_speed_ms, 2)} m/s`,
            operation.average_height_m === null ? '—' : `${formatNumber(operation.average_height_m, 2)} m`,
            operation.average_row_spacing === null ? '—' : formatNumber(operation.average_row_spacing, 2),
            operation.average_battery_start_level === null ? '—' : `${formatNumber(operation.average_battery_start_level)}%`,
            operation.average_battery_end_level === null ? '—' : `${formatNumber(operation.average_battery_end_level)}%`,
            String(operation.low_battery_segment_count),
            operation.battery_serial_numbers.join(', ') || '—',
            operation.body_codes.join(', ') || '—',
            operation.plot_ids.join(', ') || '—',
          ]),
        }
        : reportType === 'maintenance'
          ? {
            headers: ['Fecha', 'Activo', 'Código', 'Intervención', 'Estado', 'Técnico', 'Costo', 'Diagnóstico / resultado'],
            rows: filteredMaintenance.map((record) => [
              formatDate(record.performed_at),
              record.asset_name,
              record.asset_code,
              record.maintenance_type_name,
              maintenanceStatusLabel(record.status),
              record.technician_name,
              record.cost === null ? 'Sin registrar' : formatCurrency(Number(record.cost)),
              [record.diagnosis, record.outcome].filter(Boolean).join(' · ') || '—',
            ]),
          }
          : {
            headers: ['Fecha y hora', 'Operación', 'Dron', 'Código', 'Finca', 'Horas', 'Registrado por', 'Observaciones'],
            rows: filteredFlights.map((flight) => [
              formatDate(flight.logged_at),
              flight.operation_number === null ? '—' : `#${flight.operation_number}`,
              flight.drone_name,
              flight.drone_code,
              flight.farm_name,
              `${formatHours(Number(flight.flight_hours))} h`,
              flight.recorded_by_name,
              flight.notes || '—',
            ]),
          }
      const fileKey = reportType === 'operations' ? 'fumigaciones' : reportType === 'maintenance' ? 'mantenimientos' : 'vuelos'
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
      doc.setProperties({
        title: `Informe de ${reportTitle.toLocaleLowerCase('es-CO')} · Sky Logic`,
        subject: `Reporte del ${startDate} al ${endDate}`,
        author: 'Sky Logic',
      })
      doc.setFillColor(12, 27, 49)
      doc.rect(0, 0, 297, 34, 'F')
      doc.setTextColor(104, 176, 255)
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(10)
      doc.text('SKY LOGIC', 15, 12)
      doc.setTextColor(255, 255, 255)
      doc.setFontSize(20)
      doc.text(`Informe de ${reportTitle.toLocaleLowerCase('es-CO')}`, 15, 23)
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(8)
      doc.text('Gestión de operaciones', 282, 13, { align: 'right' })
      doc.text(`Generado el ${generatedAt}`, 282, 22, { align: 'right' })

      metrics.forEach((metric, index) => {
        const x = 15 + index * 67
        doc.setFillColor(246, 249, 253)
        doc.setDrawColor(224, 231, 239)
        doc.roundedRect(x, 42, 63, 24, 2, 2, 'FD')
        doc.setFillColor(49, 139, 240)
        doc.roundedRect(x, 42, 2, 24, 1, 1, 'F')
        doc.setTextColor(83, 96, 114)
        doc.setFont('helvetica', 'normal')
        doc.setFontSize(7)
        doc.text(metric.label, x + 6, 50)
        doc.setTextColor(22, 38, 59)
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(12)
        doc.text(metric.value, x + 6, 60)
      })

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(8)
      doc.setTextColor(83, 96, 114)
      doc.text(`Periodo: ${startDate} — ${endDate}    ·    ${filterLabels.join('    ·    ')}`, 15, 74)
      autoTable(doc, {
        startY: 81,
        margin: { top: 35, left: 12, right: 12, bottom: 14 },
        head: [table.headers],
        body: table.rows,
        theme: 'grid',
        headStyles: { fillColor: [20, 45, 76], textColor: [255, 255, 255], fontSize: reportType === 'operations' ? 5 : 7 },
        styles: { font: 'helvetica', fontSize: reportType === 'operations' ? 5 : 7, cellPadding: reportType === 'operations' ? 1 : 2, overflow: 'linebreak', textColor: [42, 54, 70] },
        alternateRowStyles: { fillColor: [246, 249, 253] },
        didDrawPage: () => {
          doc.setFillColor(12, 27, 49)
          doc.rect(0, 0, 297, 25, 'F')
          doc.setTextColor(104, 176, 255)
          doc.setFont('helvetica', 'bold')
          doc.setFontSize(8)
          doc.text(`SKY LOGIC · ${reportTitle.toLocaleUpperCase('es-CO')}`, 12, 9)
          doc.setTextColor(255, 255, 255)
          doc.setFontSize(12)
          doc.text(`${startDate} — ${endDate}`, 12, 19)
        },
      })
      const pageCount = doc.getNumberOfPages()
      for (let page = 1; page <= pageCount; page += 1) {
        doc.setPage(page)
        doc.setDrawColor(220, 227, 236)
        doc.line(12, 201, 285, 201)
        doc.setFont('helvetica', 'normal')
        doc.setFontSize(7)
        doc.setTextColor(110, 122, 138)
        doc.text(`Sky Logic · Informe de ${reportTitle.toLocaleLowerCase('es-CO')} · ${generatedAt}`, 12, 206)
        doc.text(`Página ${page} de ${pageCount}`, 285, 206, { align: 'right' })
      }
      doc.save(`sky-logic-${fileKey}-${startDate}-${endDate}.pdf`)
    } catch (exportError) {
      setError(`No se pudo generar el informe PDF: ${exportError instanceof Error ? exportError.message : String(exportError)}`)
    } finally {
      setExportingPdf(false)
    }
  }

  const reportTitle = reportType === 'flights'
    ? 'Horas de vuelo'
    : reportType === 'maintenance' ? 'Mantenimientos' : 'Actividad de fumigación'
  const reportDescription = reportType === 'flights'
    ? 'Consulta por periodo, dron y finca; exporta el detalle para informes.'
    : reportType === 'maintenance'
      ? 'Consulta intervenciones, estado, costo y técnico responsable por periodo.'
      : 'Compara pilotos, fincas atendidas, área, consumo y condiciones de aplicación.'
  const reportRecordCount = reportType === 'flights'
    ? filteredFlights.length
    : reportType === 'maintenance' ? filteredMaintenance.length : filteredActivityOperations.length
  const reportHasRecords = reportType === 'flights'
    ? filteredFlights.length > 0
    : reportType === 'maintenance' ? filteredMaintenance.length > 0 : filteredActivityOperations.length > 0

  if (permissionChecked && !canRead && !error) {
    return <section className="reports-page"><div className="reports-message"><AlertTriangle size={20} /><strong>Acceso restringido</strong><span>Tu rol no tiene el permiso Consultar reportes.</span></div></section>
  }

  return (
    <motion.section className="reports-page" initial={reduceMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <div className="reports-tabs" role="tablist" aria-label="Tipo de reporte">
      <button type="button" role="tab" aria-selected={activeView === 'reports' && reportType === 'flights'} className={activeView === 'reports' && reportType === 'flights' ? 'is-selected' : ''} onClick={() => { setActiveView('reports'); setReportType('flights') }}>Horas de vuelo</button>
      <button type="button" role="tab" aria-selected={activeView === 'reports' && reportType === 'maintenance'} className={activeView === 'reports' && reportType === 'maintenance' ? 'is-selected' : ''} onClick={() => { setActiveView('reports'); setReportType('maintenance') }}>Mantenimientos</button>
      <button type="button" role="tab" aria-selected={activeView === 'reports' && reportType === 'operations'} className={activeView === 'reports' && reportType === 'operations' ? 'is-selected' : ''} onClick={() => { setActiveView('reports'); setReportType('operations') }}>Fumigaciones</button>
      <button type="button" role="tab" aria-selected={activeView === 'projections'} className={activeView === 'projections' ? 'is-selected' : ''} onClick={() => setActiveView('projections')}>Proyecciones</button>
      </div>
    {error && <div className="inline-error" role="alert"><AlertTriangle size={16} />{error}</div>}
    {activeView === 'projections' ? (
      <ProjectionsPanel
        operations={projectionOperations}
        loading={projectionLoading}
        todayDate={todayDate}
        onRefresh={() => void loadProjectionHistory()}
      />
    ) : <>
      <header className="reports-toolbar">
        <div><strong>{reportTitle}</strong><span>{reportDescription}</span></div>
        <div className="reports-controls">
          <label><CalendarDays size={15} /><span>Desde</span><input aria-label="Fecha inicial" type="date" value={startDate} max={endDate} onChange={(event) => setStartDate(event.target.value)} /></label>
          <label><CalendarDays size={15} /><span>Hasta</span><input aria-label="Fecha final" type="date" value={endDate} min={startDate} max={todayDate} onChange={(event) => setEndDate(event.target.value)} /></label>
          {reportType === 'flights' ? (
            <select aria-label="Filtrar por dron" value={selectedDrone} onChange={(event) => setSelectedDrone(event.target.value)}><option value="">Todos los drones</option>{droneOptions.map((drone) => <option key={drone.id} value={drone.id}>{drone.name} · {drone.code}</option>)}</select>
          ) : reportType === 'maintenance' ? (
            <select aria-label="Filtrar por estado de mantenimiento" value={maintenanceStatus} onChange={(event) => {
              const status = event.target.value
              setMaintenanceStatus(status === '' ? '' : isMaintenanceStatus(status) ? status : '')
            }}>
              <option value="">Todos los estados</option><option value="open">Abierto</option><option value="in_progress">En progreso</option><option value="completed">Finalizado</option><option value="cancelled">Cancelado</option>
            </select>
          ) : (
            <>
              <select aria-label="Filtrar por finca" value={selectedFarm} onChange={(event) => setSelectedFarm(event.target.value)}><option value="">Todas las fincas</option>{activityFarmOptions.map((farm) => <option key={farm.id} value={farm.id}>{farm.name}</option>)}</select>
              <select aria-label="Filtrar por piloto" value={selectedPilot} onChange={(event) => setSelectedPilot(event.target.value)}><option value="">Todos los pilotos</option>{activityPilotOptions.map((pilot) => <option key={pilot.id} value={pilot.id}>{pilot.name}</option>)}</select>
            </>
          )}
          <button className="icon-button" type="button" aria-label="Actualizar reporte" onClick={() => void loadReport()} disabled={loading}><RefreshCw size={17} /></button>
          <button className="primary-button" type="button" onClick={() => void exportReportPdf()} disabled={loading || exportingPdf || !reportHasRecords}><Download size={15} /> {exportingPdf ? 'Generando PDF…' : 'Descargar informe'}</button>
        </div>
      </header>
      <div className="reports-stats">
        {reportType === 'flights' ? <>
          <article><span><Activity size={17} /></span><div><strong>{loading ? '…' : formatHours(totalHours)} h</strong><small>Horas de vuelo</small></div></article>
          <article><span><CalendarDays size={17} /></span><div><strong>{loading ? '…' : filteredFlights.length}</strong><small>Registros de vuelo</small></div></article>
          <article><span><Activity size={17} /></span><div><strong>{loading ? '…' : dronesUsed}</strong><small>Drones utilizados</small></div></article>
          <article><span><Activity size={17} /></span><div><strong>{loading ? '…' : farmsVisited}</strong><small>Fincas atendidas</small></div></article>
        </> : reportType === 'maintenance' ? <>
          <article><span><Activity size={17} /></span><div><strong>{loading ? '…' : filteredMaintenance.length}</strong><small>Intervenciones</small></div></article>
          <article><span><CalendarDays size={17} /></span><div><strong>{loading ? '…' : openMaintenanceCount}</strong><small>Abiertas o en progreso</small></div></article>
          <article><span><Activity size={17} /></span><div><strong>{loading ? '…' : completedMaintenanceCount}</strong><small>Finalizadas</small></div></article>
          <article><span><Activity size={17} /></span><div><strong>{loading ? '…' : formatCurrency(maintenanceCost)}</strong><small>Costo registrado</small></div></article>
        </> : <>
          <article><span><Sprout size={17} /></span><div><strong>{loading ? '…' : fumigations.length}</strong><small>Fumigaciones</small></div></article>
          <article><span><MapPin size={17} /></span><div><strong>{loading ? '…' : activityTotals.farmCount}</strong><small>Fincas atendidas</small></div></article>
          <article><span><UsersRound size={17} /></span><div><strong>{loading ? '…' : activityTotals.pilotCount}</strong><small>Pilotos participantes</small></div></article>
          <article><span><Sprout size={17} /></span><div><strong>{loading ? '…' : `${formatNumber(activityTotals.area)} ha`}</strong><small>Área aplicada</small></div></article>
          <article><span><Sprout size={17} /></span><div><strong>{loading ? '…' : activityTotals.areaMu === null ? '—' : `${formatNumber(activityTotals.areaMu)} Mu`}</strong><small>Área fumigada</small></div></article>
          <article><span><Droplets size={17} /></span><div><strong>{loading ? '…' : `${formatNumber(activityTotals.liters)} L`}</strong><small>Litros utilizados</small></div></article>
          <article><span><Droplets size={17} /></span><div><strong>{loading ? '…' : activityTotals.amountTotalsByUnit.map(([unit, amount]) => `${formatNumber(amount)} ${unit}`).join(' · ') || '—'}</strong><small>Cantidad aplicada</small></div></article>
          <article><span><Timer size={17} /></span><div><strong>{loading ? '…' : formatMinutes(activityTotals.flightMinutes)}</strong><small>Tiempo total de vuelo</small></div></article>
          <article><span><Timer size={17} /></span><div><strong>{loading ? '…' : formatMinutes(activityTotals.operationMinutes)}</strong><small>Tiempo total de operación</small></div></article>
          <article><span><Plane size={17} /></span><div><strong>{loading ? '…' : activityTotals.takeoffs}</strong><small>Despegues</small></div></article>
          <article><span><Gauge size={17} /></span><div><strong>{loading ? '…' : activityTotals.averageUsagePerMu === null ? '—' : `${formatNumber(activityTotals.averageUsagePerMu, 2)} L/Kg/Mu`}</strong><small>Uso promedio por Mu</small></div></article>
          <article><span><Wind size={17} /></span><div><strong>{loading ? '…' : activityTotals.speed === null ? '—' : `${formatNumber(activityTotals.speed, 2)} m/s`}</strong><small>Velocidad promedio</small></div></article>
          <article><span><Mountain size={17} /></span><div><strong>{loading ? '…' : activityTotals.altitude === null ? '—' : `${formatNumber(activityTotals.altitude, 2)} m`}</strong><small>Altura promedio</small></div></article>
          <article><span><Activity size={17} /></span><div><strong>{loading ? '…' : activityTotals.rowSpacing === null ? '—' : formatNumber(activityTotals.rowSpacing, 2)}</strong><small>Row spacing promedio</small></div></article>
          <article><span><Timer size={17} /></span><div><strong>{loading ? '…' : activityTotals.flightSegmentCount}</strong><small>Tramos de vuelo</small></div></article>
          <article><span><Activity size={17} /></span><div><strong>{loading ? '…' : activityTotals.batteryStartLevel === null ? '—' : `${formatNumber(activityTotals.batteryStartLevel)}%`}</strong><small>Batería inicial promedio</small></div></article>
          <article><span><Activity size={17} /></span><div><strong>{loading ? '…' : activityTotals.batteryEndLevel === null ? '—' : `${formatNumber(activityTotals.batteryEndLevel)}%`}</strong><small>Batería final promedio</small></div></article>
          <article><span><AlertTriangle size={17} /></span><div><strong>{loading ? '…' : activityTotals.lowBatterySegments}</strong><small>Tramos con batería &lt;20%</small></div></article>
          <article><span><Activity size={17} /></span><div><strong>{loading ? '…' : activityTotals.batteryCount}</strong><small>Baterías identificadas</small></div></article>
          <article><span><Activity size={17} /></span><div><strong>{loading ? '…' : activityTotals.bodyCodeCount}</strong><small>Body Codes</small></div></article>
          <article><span><MapPin size={17} /></span><div><strong>{loading ? '…' : activityTotals.plotCount}</strong><small>Plots identificados</small></div></article>
        </>}
      </div>
      <Suspense fallback={<div className="reports-message">Cargando gráficos…</div>}>
        <ReportsCharts
          reportType={reportType}
          loading={loading}
          title={trendConfig.title}
          unit={trendConfig.unit}
          color={trendConfig.color}
          trendData={trendData}
          trendMetric={trendMetric}
          metricOptions={reportType === 'flights'
            ? [{ value: 'primary', label: 'Horas' }, { value: 'secondary', label: 'Vuelos' }]
            : reportType === 'operations'
                ? [{ value: 'primary', label: 'Área' }, { value: 'secondary', label: 'Cantidad' }]
              : [{ value: 'primary', label: 'Registros' }, { value: 'secondary', label: 'Costos' }]}
          startDate={startDate}
          endDate={endDate}
          todayDate={todayDate}
          droneTotals={flightDroneTotals}
          maintenanceTotals={maintenanceTypeTotals}
          onMetricChange={setTrendMetric}
          onPeriodChange={(days) => {
            setStartDate(shiftDateKey(todayDate, -(days - 1)))
            setEndDate(todayDate)
          }}
        />
      </Suspense>
      {reportType === 'operations' && (
        <div className="reports-insights-grid">
          <RankingBars
            title="Pilotos con mayor cobertura"
            description="Ordenados por cantidad de fincas fumigadas; incluye área en hectáreas y Mu."
            emptyLabel="No hay pilotos con fumigaciones en este periodo."
            measure="fincas"
            entries={activityRankings.pilots.map((pilot) => ({
              id: pilot.id,
              name: pilot.name,
              value: pilot.farms.size,
              detail: `${pilot.operations} fumigaciones · ${formatNumber(pilot.area)} ha · ${formatNumber(pilot.areaMu)} Mu`,
            }))}
          />
          <RankingBars
            title="Fincas con más fumigaciones"
            description="Ranking por operaciones con dron, incluyendo área, cantidades aplicadas y pilotos."
            emptyLabel="No hay fincas fumigadas en este periodo."
            measure="fumigaciones"
            entries={activityRankings.farms.map((farm) => ({
              id: farm.id,
              name: farm.name,
              value: farm.operations,
              detail: [
                `${formatNumber(farm.area)} ha`,
                `${formatNumber(farm.areaMu)} Mu`,
                farm.liters ? `${formatNumber(farm.liters)} L` : '',
                ...[...farm.amounts.entries()].map(([unit, amount]) => `${formatNumber(amount)} ${unit}`),
                `${farm.pilots.size} pilotos`,
              ].filter(Boolean).join(' · '),
            }))}
          />
        </div>
      )}
      <section className="reports-table-section">
        <header><div><h2>Detalle de {reportType === 'flights' ? 'vuelos' : reportType === 'maintenance' ? 'mantenimientos' : 'operaciones'}</h2><p>{startDate} — {endDate}</p></div><span>{reportRecordCount} registros</span></header>
        {loading ? <div className="reports-message">Cargando reporte…</div> : reportType === 'operations' ? filteredActivityOperations.length === 0 ? (
          <div className="reports-message"><Activity size={20} /><strong>Sin operaciones en este periodo</strong><span>Prueba con otras fechas o cambia los filtros de finca y piloto.</span></div>
        ) : (
          <div className="reports-table-wrap">
            <table className="reports-table">
              <thead><tr><th>Fecha</th><th>Operación</th><th>Duración</th><th>Finca</th><th>Tipo</th><th>Pilotos</th><th>Drones</th><th>Tramos</th><th>Despegues</th><th>Vuelo</th><th>Área ha</th><th>Área Mu</th><th>Litros</th><th>Cantidad L/Kg</th><th>Uso/Mu</th><th>Velocidad</th><th>Altura</th><th>Row spacing</th><th>Batería inicio</th><th>Batería fin</th><th>Alertas &lt;20%</th><th>Baterías</th><th>Body Codes</th><th>Plots</th><th>Mezcla</th></tr></thead>
              <tbody>{filteredActivityOperations.map((operation) => (
                <tr key={operation.id}>
                  <td>{formatDate(operation.departure_at)}</td>
                  <td>#{operation.operation_number}</td>
                  <td>{operation.operation_duration_minutes === null ? '—' : formatMinutes(operation.operation_duration_minutes)}</td>
                  <td>{operation.farm_name}</td>
                  <td>{operation.task_type || '—'}</td>
                  <td>{operation.pilot_names.join(', ') || '—'}</td>
                  <td>{operation.drone_names.join(', ') || '—'}</td>
                  <td>{operation.flight_segments.length}</td>
                  <td>{operation.takeoff_count ?? '—'}</td>
                  <td>{operation.flight_minutes ? formatMinutes(operation.flight_minutes) : '—'}</td>
                  <td>{operation.area_ha === null ? '—' : `${formatNumber(operation.area_ha)} ha`}</td>
                  <td>{operation.total_area_mu === null ? '—' : `${formatNumber(operation.total_area_mu)} Mu`}</td>
                  <td>{operation.total_liters === null ? '—' : `${formatNumber(operation.total_liters)} L`}</td>
                  <td>{operation.total_applied_amount === null ? '—' : `${formatNumber(operation.total_applied_amount)} ${operation.amount_unit_label ?? 'L/Kg'}`}</td>
                  <td>{operation.average_usage_per_mu === null ? '—' : formatNumber(operation.average_usage_per_mu, 2)}</td>
                  <td>{operation.average_speed_ms === null ? '—' : `${formatNumber(operation.average_speed_ms, 2)} m/s`}</td>
                  <td>{operation.average_height_m === null ? '—' : `${formatNumber(operation.average_height_m, 2)} m`}</td>
                  <td>{operation.average_row_spacing === null ? '—' : formatNumber(operation.average_row_spacing, 2)}</td>
                  <td>{operation.average_battery_start_level === null ? '—' : `${formatNumber(operation.average_battery_start_level)}%`}</td>
                  <td>{operation.average_battery_end_level === null ? '—' : `${formatNumber(operation.average_battery_end_level)}%`}</td>
                  <td>{operation.low_battery_segment_count}</td>
                  <td>{operation.battery_serial_numbers.join(', ') || '—'}</td>
                  <td>{operation.body_codes.join(', ') || '—'}</td>
                  <td>{operation.plot_ids.join(', ') || '—'}</td>
                  <td>{operation.mixture || '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : reportType === 'flights' ? filteredFlights.length === 0 ? (
          <div className="reports-message"><Activity size={20} /><strong>Sin vuelos en este periodo</strong><span>Prueba con otras fechas o verifica los registros de vuelos.</span></div>
        ) : (
          <div className="reports-table-wrap">
            <table className="reports-table">
              <thead><tr><th>Fecha</th><th>Operación</th><th>Dron</th><th>Finca</th><th>Horas</th><th>Registrado por</th></tr></thead>
              <tbody>{filteredFlights.map((flight) => (
                <tr key={flight.id}>
                  <td>{formatDate(flight.logged_at)}</td>
                  <td>{flight.operation_number === null ? '—' : `#${flight.operation_number}`}</td>
                  <td><strong>{flight.drone_name}</strong><small>{flight.drone_code}</small></td>
                  <td>{flight.farm_name}</td>
                  <td>{formatHours(Number(flight.flight_hours))} h</td>
                  <td>{flight.recorded_by_name}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : filteredMaintenance.length === 0 ? (
          <div className="reports-message"><Activity size={20} /><strong>Sin mantenimientos en este periodo</strong><span>Prueba con otras fechas o estados para encontrar intervenciones.</span></div>
        ) : <div className="reports-table-wrap">
          <table className="reports-table">
            <thead><tr><th>Fecha</th><th>Activo</th><th>Intervención</th><th>Estado</th><th>Técnico</th><th>Costo</th><th>Diagnóstico / resultado</th></tr></thead>
            <tbody>{filteredMaintenance.map((record) => (
              <tr key={record.id}>
                <td>{formatDate(record.performed_at)}</td>
                <td><strong>{record.asset_name}</strong><small>{record.asset_code}</small></td>
                <td>{record.maintenance_type_name}</td>
                <td>{maintenanceStatusLabel(record.status)}</td>
                <td>{record.technician_name}</td>
                <td>{record.cost === null ? 'Sin registrar' : formatCurrency(Number(record.cost))}</td>
                <td>{[record.diagnosis, record.outcome].filter(Boolean).join(' · ') || '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>}
      </section>
      </>}
    </motion.section>
  )
}

function RankingBars({
  title,
  description,
  emptyLabel,
  measure,
  entries,
}: {
  title: string
  description: string
  emptyLabel: string
  measure: string
  entries: Array<{ id: string; name: string; value: number; detail: string }>
}) {
  const maximum = Math.max(0, ...entries.map((entry) => entry.value))
  return (
    <section className="reports-ranking">
      <header><div><h2>{title}</h2><p>{description}</p></div></header>
      {entries.length === 0 ? <div className="reports-message">{emptyLabel}</div> : (
        <ol>
          {entries.map((entry) => (
            <li key={entry.id}>
              <div className="reports-ranking-label">
                <strong>{entry.name}</strong>
                <span>{entry.value} {measure}</span>
              </div>
              <div className="reports-ranking-track" role="img" aria-label={`${entry.name}: ${entry.value} ${measure}`}>
                <span style={{ width: `${maximum > 0 ? (entry.value / maximum) * 100 : 0}%` }} />
              </div>
              <small>{entry.detail}</small>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
