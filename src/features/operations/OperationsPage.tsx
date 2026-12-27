import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, ChevronDown, Clock3, FileSpreadsheet, MapPin, RefreshCw, Trash2, Truck, X } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { supabase } from '../../lib/supabase'
import { ExcelOperationsImport } from './ExcelOperationsImport'
import './operations.css'

type Farm = { id: string; name: string; municipality: string | null; active: boolean }
type Asset = { id: string; internal_code: string; name: string; asset_type_code: string; status: string }
type Member = { user_id: string; display_name: string }
type Pilot = { id: string; full_name: string; phone: string | null; license_number: string | null; active: boolean }
type Location = { id: string; name: string }
type Operation = {
  id: string
  operation_number: number
  status: string
  farm_id: string
  municipality: string | null
  field_location: string | null
  departure_at: string | null
  returned_at: string | null
  operation_ended_at: string | null
  task_type: string | null
  drone_asset_id: string | null
  pilot_id: string | null
  takeoff_count: number | null
  flight_time_minutes: number | null
  flight_time_seconds: number | null
  volume_l_ha: number | null
  total_liters: number | null
  mixture: string | null
  area_ha: number | null
  area_mu: number | null
  total_amount: number | null
  amount_unit: string | null
  usage_per_mu: number | null
  temperature_c: number | null
  relative_humidity: number | null
  kp: number | null
  speed_ms: number | null
  average_altitude_m: number | null
  supervisor_name: string | null
  equipper_name: string | null
  created_at: string
  notes: string | null
}
type OperationEditDraft = {
  farm_id: string
  drone_asset_id: string
  pilot_id: string
  started_at: string
  ended_at: string
  takeoff_count: string
  flight_hours: string
  flight_minutes: string
  volume_l_ha: string
  total_liters: string
  mixture: string
  area_ha: string
  temperature_c: string
  relative_humidity: string
  kp: string
  speed_ms: string
  average_altitude_m: string
  supervisor_name: string
  equipper_name: string
  municipality: string
  field_location: string
  notes: string
}
const emptyOperationEditDraft: OperationEditDraft = {
  farm_id: '',
  drone_asset_id: '',
  pilot_id: '',
  started_at: '',
  ended_at: '',
  takeoff_count: '',
  flight_hours: '',
  flight_minutes: '',
  volume_l_ha: '',
  total_liters: '',
  mixture: '',
  area_ha: '',
  temperature_c: '',
  relative_humidity: '',
  kp: '',
  speed_ms: '',
  average_altitude_m: '',
  supervisor_name: '',
  equipper_name: '',
  municipality: '',
  field_location: '',
  notes: '',
}
type OperationAsset = {
  id: string
  operation_id: string
  asset_id: string
  pilot_id: string | null
  returned_at: string | null
  return_condition: string | null
}

type OperationAssetView = OperationAsset & { asset: Asset | null; pilot: Pilot | null }
type BatteryStat = {
  battery_asset_id: string
  battery_name: string
  battery_serial_number: string | null
  flight_hours: number
  last_battery_level: number | null
  last_flight_at: string | null
}
type FlightSegmentRecord = {
  id: string
  operation_id: string
  segment_number: number
  drone_asset_id: string | null
  pilot_id: string | null
  started_at: string
  ended_at: string
  flight_time_seconds: number
  task_type: string | null
  battery_serial_number: string | null
  battery_start_level: number | null
  battery_end_level: number | null
  area_mu: number | null
  total_amount: number | null
  amount_unit: string | null
  usage_per_mu: number | null
  speed_ms: number | null
  height_m: number | null
  row_spacing: number | null
  body_code: string | null
  plot_id: string | null
}

const returnConditions = [
  { code: 'good', label: 'En buen estado' },
  { code: 'damaged', label: 'Dañado' },
  { code: 'missing', label: 'Faltante' },
  { code: 'needs_inspection', label: 'Requiere inspección' },
] as const

function localDateTimeValue(value?: string | null) {
  const date = value ? new Date(value) : new Date()
  date.setTime(date.getTime() - date.getTimezoneOffset() * 60_000)
  return date.toISOString().slice(0, 16)
}

function elapsedMinutes(start: string, end: string) {
  if (!start || !end) return null
  const minutes = Math.floor((new Date(end).getTime() - new Date(start).getTime()) / 60_000)
  return Number.isFinite(minutes) && minutes >= 0 ? minutes : null
}

function formatDuration(minutes: number) {
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  return `${hours} h ${remainingMinutes} min`
}

function formatDurationSeconds(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`
}

const metricFormatter = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 })

function formatMetric(value: number) {
  return metricFormatter.format(value)
}

function optionalNumber(value: string) {
  return value === '' ? null : Number(value)
}

function operationEditDraftFrom(operation: Operation): OperationEditDraft {
  const flightMinutes = operation.flight_time_minutes ?? 0
  return {
    farm_id: operation.farm_id,
    drone_asset_id: operation.drone_asset_id ?? '',
    pilot_id: operation.pilot_id ?? '',
    started_at: operation.departure_at ? localDateTimeValue(operation.departure_at) : '',
    ended_at: operation.operation_ended_at ? localDateTimeValue(operation.operation_ended_at) : '',
    takeoff_count: operation.takeoff_count === null ? '' : String(operation.takeoff_count),
    flight_hours: operation.flight_time_minutes === null ? '' : String(Math.floor(flightMinutes / 60)),
    flight_minutes: operation.flight_time_minutes === null ? '' : String(flightMinutes % 60),
    volume_l_ha: operation.volume_l_ha === null ? '' : String(operation.volume_l_ha),
    total_liters: operation.total_liters === null ? '' : String(operation.total_liters),
    mixture: operation.mixture ?? '',
    area_ha: operation.area_ha === null ? '' : String(operation.area_ha),
    temperature_c: operation.temperature_c === null ? '' : String(operation.temperature_c),
    relative_humidity: operation.relative_humidity === null ? '' : String(operation.relative_humidity),
    kp: operation.kp === null ? '' : String(operation.kp),
    speed_ms: operation.speed_ms === null ? '' : String(operation.speed_ms),
    average_altitude_m: operation.average_altitude_m === null ? '' : String(operation.average_altitude_m),
    supervisor_name: operation.supervisor_name ?? '',
    equipper_name: operation.equipper_name ?? '',
    municipality: operation.municipality ?? '',
    field_location: operation.field_location ?? '',
    notes: operation.notes ?? '',
  }
}

function formatDate(value: string | null) {
  if (!value) return 'Pendiente'
  return new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}

function operationDateKey(value: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value))
  const values = Object.fromEntries(parts.map(({ type, value: partValue }) => [type, partValue]))
  return `${values.year}-${values.month}-${values.day}`
}

export function OperationsPage({ userId }: { userId: string }) {
  const reduceMotion = useReducedMotion()
  const [orgId, setOrgId] = useState('')
  const [operations, setOperations] = useState<Operation[]>([])
  const [operationAssets, setOperationAssets] = useState<OperationAssetView[]>([])
  const [flightSegments, setFlightSegments] = useState<FlightSegmentRecord[]>([])
  const [batteryStats, setBatteryStats] = useState<BatteryStat[]>([])
  const [farms, setFarms] = useState<Farm[]>([])
  const [assets, setAssets] = useState<Asset[]>([])
  const [relatedAssetsById, setRelatedAssetsById] = useState<Record<string, Asset>>({})
  const [members, setMembers] = useState<Member[]>([])
  const [pilots, setPilots] = useState<Pilot[]>([])
  const [busyPilotIds, setBusyPilotIds] = useState<string[]>([])
  const [locations, setLocations] = useState<Location[]>([])
  const [canManage, setCanManage] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [expandedOperationId, setExpandedOperationId] = useState<string | null>(null)
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [dateOrder, setDateOrder] = useState<'newest' | 'oldest'>('newest')
  const [importOpen, setImportOpen] = useState(false)
  const [farmOpen, setFarmOpen] = useState(false)
  const [returning, setReturning] = useState<OperationAssetView | null>(null)
  const [editingOperation, setEditingOperation] = useState<Operation | null>(null)
  const [deletingOperation, setDeletingOperation] = useState<Operation | null>(null)
  const [assigningPilotAssetId, setAssigningPilotAssetId] = useState('')
  const [profileName, setProfileName] = useState('')
  const [needsProfile, setNeedsProfile] = useState(false)
  const [farmDraft, setFarmDraft] = useState({ name: '', municipality: '' })
  const [returnDraft, setReturnDraft] = useState({
    condition: 'good',
    returned_by_user_id: userId,
    received_by_user_id: userId,
    location_id: '',
    notes: '',
    flight_hours: '',
  })
  const [operationEditDraft, setOperationEditDraft] = useState<OperationEditDraft>(emptyOperationEditDraft)

  const loadData = useCallback(async () => {
    if (!supabase) return
    setError('')

    const { data: membership, error: membershipError } = await supabase
      .from('memberships')
      .select('org_id')
      .eq('user_id', userId)
      .eq('active', true)
      .limit(1)
      .maybeSingle()

    if (membershipError) {
      setError(membershipError.message)
      setLoading(false)
      return
    }
    if (!membership) {
      setError('Tu cuenta no tiene una membresía activa en Sky Logic.')
      setLoading(false)
      return
    }

    const currentOrgId = membership.org_id
    setOrgId(currentOrgId)
    const [operationsResult, farmsResult, assetsResult, membershipsResult, profilesResult, pilotsResult, locationsResult, permissionResult, busyPilotsResult, batteryStatsResult] =
      await Promise.all([
        supabase
          .from('operations')
          .select('id, operation_number, status, farm_id, municipality, field_location, departure_at, returned_at, operation_ended_at, task_type, drone_asset_id, pilot_id, takeoff_count, flight_time_minutes, flight_time_seconds, volume_l_ha, total_liters, mixture, area_ha, area_mu, total_amount, amount_unit, usage_per_mu, temperature_c, relative_humidity, kp, speed_ms, average_altitude_m, supervisor_name, equipper_name, created_at, notes')
          .eq('org_id', currentOrgId)
          .order('departure_at', { ascending: false, nullsFirst: false })
          .order('created_at', { ascending: false })
          .range(0, 999),
        supabase
          .from('farms')
          .select('id, name, municipality, active')
          .eq('org_id', currentOrgId)
          .order('name'),
        supabase
          .from('assets')
          .select('id, internal_code, name, asset_type_code, status')
          .eq('org_id', currentOrgId)
          .eq('active', true)
          .in('status', ['available', 'preparing'])
          .order('internal_code'),
        supabase
          .from('memberships')
          .select('user_id')
          .eq('org_id', currentOrgId)
          .eq('active', true),
        supabase
          .from('user_profiles')
          .select('user_id, display_name')
          .eq('org_id', currentOrgId),
        supabase
          .from('pilots')
          .select('id, full_name, phone, license_number, active')
          .eq('org_id', currentOrgId)
          .order('full_name'),
        supabase
          .from('locations')
          .select('id, name')
          .eq('org_id', currentOrgId)
          .eq('active', true)
          .order('name'),
        supabase.rpc('has_org_permission', {
          target_org: currentOrgId,
          permission: 'operations.manage',
        }),
        supabase.from('operation_assets')
          .select('pilot_id')
          .eq('org_id', currentOrgId)
          .is('returned_at', null)
          .not('pilot_id', 'is', null),
        supabase.rpc('get_battery_operation_stats', { p_org_id: currentOrgId }),
      ])

    const firstError = operationsResult.error
      ?? farmsResult.error
      ?? assetsResult.error
      ?? membershipsResult.error
      ?? profilesResult.error
      ?? pilotsResult.error
      ?? locationsResult.error
      ?? permissionResult.error
      ?? busyPilotsResult.error
      ?? batteryStatsResult.error
    if (firstError) {
      setError(firstError.message)
      setLoading(false)
      return
    }

    const profileById = new Map((profilesResult.data ?? []).map((profile) => [profile.user_id, profile.display_name]))
    const activeMembers = (membershipsResult.data ?? []).map(({ user_id }) => ({
      user_id,
      display_name: profileById.get(user_id) ?? 'Usuario sin nombre registrado',
    }))
    const operationRows = [...(operationsResult.data ?? [])]
    let hasMoreOperations = operationRows.length === 1000
    let operationOffset = operationRows.length
    while (hasMoreOperations) {
      const { data, error: operationPageError } = await supabase.from('operations')
        .select('id, operation_number, status, farm_id, municipality, field_location, departure_at, returned_at, operation_ended_at, task_type, drone_asset_id, pilot_id, takeoff_count, flight_time_minutes, flight_time_seconds, volume_l_ha, total_liters, mixture, area_ha, area_mu, total_amount, amount_unit, usage_per_mu, temperature_c, relative_humidity, kp, speed_ms, average_altitude_m, supervisor_name, equipper_name, created_at, notes')
        .eq('org_id', currentOrgId)
        .order('departure_at', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .range(operationOffset, operationOffset + 999)
      if (operationPageError) {
        setError(operationPageError.message)
        setLoading(false)
        return
      }
      operationRows.push(...(data ?? []))
      hasMoreOperations = data?.length === 1000
      operationOffset += 1000
    }
    const operationIds = operationRows.map(({ id }) => id)
    const openAssetsResult = operationIds.length
      ? await supabase
        .from('operation_assets')
        .select('id, operation_id, asset_id, pilot_id, returned_at, return_condition')
        .eq('org_id', currentOrgId)
        .in('operation_id', operationIds)
      : { data: [], error: null }

    if (openAssetsResult.error) {
      setError(openAssetsResult.error.message)
      setLoading(false)
      return
    }

    const segmentRows: FlightSegmentRecord[] = []
    let segmentOffset = 0
    let hasMoreSegments = operationIds.length > 0
    while (hasMoreSegments) {
      const { data, error: segmentError } = await supabase.from('operation_flight_segments')
        .select('id, operation_id, segment_number, drone_asset_id, pilot_id, started_at, ended_at, flight_time_seconds, task_type, battery_serial_number, battery_start_level, battery_end_level, area_mu, total_amount, amount_unit, usage_per_mu, speed_ms, height_m, row_spacing, body_code, plot_id')
        .eq('org_id', currentOrgId)
        .in('operation_id', operationIds)
        .order('operation_id')
        .order('segment_number')
        .range(segmentOffset, segmentOffset + 999)
      if (segmentError) {
        setError(segmentError.message)
        setLoading(false)
        return
      }
      segmentRows.push(...(data ?? []))
      hasMoreSegments = data?.length === 1000
      segmentOffset += 1000
    }

    const assetRows = openAssetsResult.data ?? []
    const assetIds = [...new Set([
      ...assetRows.map(({ asset_id }) => asset_id),
      ...operationRows.map(({ drone_asset_id }) => drone_asset_id).filter((id): id is string => Boolean(id)),
      ...segmentRows.map(({ drone_asset_id }) => drone_asset_id).filter((id): id is string => Boolean(id)),
    ])]
    const relatedAssetsResult = assetIds.length
      ? await supabase
        .from('assets')
        .select('id, internal_code, name, asset_type_code, status')
        .eq('org_id', currentOrgId)
        .in('id', assetIds)
      : { data: [], error: null }

    if (relatedAssetsResult.error) {
      setError(relatedAssetsResult.error.message)
      setLoading(false)
      return
    }

    const assetById = new Map((relatedAssetsResult.data ?? []).map((asset) => [asset.id, asset]))
    const pilotRows = pilotsResult.data ?? []
    const pilotById = new Map(pilotRows.map((pilot) => [pilot.id, pilot]))
    setOperations(operationRows)
    setFlightSegments(segmentRows)
    setBatteryStats(batteryStatsResult.data ?? [])
    setOperationAssets(assetRows.map((row) => ({
      ...row,
      asset: assetById.get(row.asset_id) ?? null,
      pilot: row.pilot_id ? pilotById.get(row.pilot_id) ?? null : null,
    })))
    setFarms(farmsResult.data ?? [])
    setAssets(assetsResult.data ?? [])
    setRelatedAssetsById(Object.fromEntries(assetById))
    setMembers(activeMembers)
    setPilots(pilotRows)
    setBusyPilotIds([...new Set((busyPilotsResult.data ?? []).map(({ pilot_id }) => pilot_id).filter((id): id is string => Boolean(id)))])
    setLocations(locationsResult.data ?? [])
    setCanManage(permissionResult.data === true)
    setNeedsProfile(!profileById.has(userId))
    setLoading(false)
  }, [userId])

  useEffect(() => {
    const timeout = window.setTimeout(() => void loadData(), 0)
    return () => window.clearTimeout(timeout)
  }, [loadData])

  useEffect(() => {
    const client = supabase
    if (!client || !orgId) return
    const channel = client
      .channel(`operations-${orgId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'operations', filter: `org_id=eq.${orgId}` }, () => void loadData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'operation_flight_segments', filter: `org_id=eq.${orgId}` }, () => void loadData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'operation_assets', filter: `org_id=eq.${orgId}` }, () => void loadData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'assets', filter: `org_id=eq.${orgId}` }, () => void loadData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pilots', filter: `org_id=eq.${orgId}` }, () => void loadData())
      .subscribe((status, subscriptionError) => {
        if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && subscriptionError) {
          setError(subscriptionError.message)
        }
      })
    return () => {
      void client.removeChannel(channel)
    }
  }, [loadData, orgId])

  const farmNames = useMemo(() => new Map(farms.map((farm) => [farm.id, farm.name])), [farms])
  const assetsByOperation = useMemo(() => {
    const grouped = new Map<string, OperationAssetView[]>()
    for (const asset of operationAssets) {
      const current = grouped.get(asset.operation_id) ?? []
      current.push(asset)
      grouped.set(asset.operation_id, current)
    }
    return grouped
  }, [operationAssets])
  const segmentsByOperation = useMemo(() => {
    const grouped = new Map<string, FlightSegmentRecord[]>()
    for (const segment of flightSegments) {
      const current = grouped.get(segment.operation_id) ?? []
      current.push(segment)
      grouped.set(segment.operation_id, current)
    }
    return grouped
  }, [flightSegments])
  const sortedOperations = useMemo(() => [...operations].sort((a, b) => {
    const aDate = Date.parse(a.departure_at ?? a.created_at)
    const bDate = Date.parse(b.departure_at ?? b.created_at)
    const dateDifference = dateOrder === 'newest' ? bDate - aDate : aDate - bDate
    if (dateDifference !== 0) return dateDifference
    const createdDifference = Date.parse(a.created_at) - Date.parse(b.created_at)
    return dateOrder === 'newest' ? -createdDifference : createdDifference
  }), [dateOrder, operations])
  const visibleOperations = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase()
    return sortedOperations.filter((operation) => {
      const operationDay = operationDateKey(operation.departure_at ?? operation.created_at)
      if (startDate && operationDay < startDate) return false
      if (endDate && operationDay > endDate) return false
      const searchable = [
        String(operation.operation_number),
        farmNames.get(operation.farm_id),
        operation.municipality,
        operation.field_location,
      ].join(' ').toLocaleLowerCase()
      return !normalized || searchable.includes(normalized)
    })
  }, [endDate, farmNames, query, sortedOperations, startDate])
  const drones = assets.filter((asset) => asset.asset_type_code === 'drone')
  const activePilots = pilots.filter((pilot) => pilot.active)
  const currentUser = members.find((member) => member.user_id === userId)

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !orgId) return
    setSaving(true)
    setError('')
    const { error: saveError } = await supabase.from('user_profiles').upsert({
      org_id: orgId,
      user_id: userId,
      display_name: profileName.trim(),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'org_id,user_id' })
    if (saveError) {
      setError(saveError.message)
    } else {
      setNotice('Tu perfil operativo quedó actualizado.')
      await loadData()
    }
    setSaving(false)
  }

  async function createFarm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !orgId) return
    setSaving(true)
    setError('')
    const { error: createError } = await supabase
      .from('farms')
      .insert({
        org_id: orgId,
        name: farmDraft.name.trim(),
        municipality: farmDraft.municipality.trim() || null,
      })
    if (createError) {
      setError(createError.message)
    } else {
      setFarmDraft({ name: '', municipality: '' })
      setFarmOpen(false)
      setNotice('Finca registrada.')
      await loadData()
    }
    setSaving(false)
  }

  async function assignPilot(operationAsset: OperationAssetView, pilotId: string) {
    if (!supabase || !orgId || !pilotId) return
    setAssigningPilotAssetId(operationAsset.id)
    setError('')
    const { error: assignmentError } = await supabase.rpc('set_operation_drone_pilot', {
      p_org_id: orgId,
      p_operation_asset_id: operationAsset.id,
      p_pilot_id: pilotId,
    })
    if (assignmentError) {
      setError(assignmentError.message)
    } else {
      setNotice('Piloto asignado al dron en esta operación.')
      await loadData()
    }
    setAssigningPilotAssetId('')
  }

  async function returnAsset(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !orgId || !returning) return
    setSaving(true)
    setError('')
    setNotice('')
    const { error: returnError } = await supabase.rpc('return_operation_asset', {
      p_org_id: orgId,
      p_operation_asset_id: returning.id,
      p_return_condition: returnDraft.condition,
      p_returned_by_user_id: returnDraft.returned_by_user_id,
      p_return_received_by_user_id: returnDraft.received_by_user_id,
      p_return_location_id: returnDraft.location_id || null,
      p_return_notes: returnDraft.notes.trim() || null,
      p_flight_hours: returning.asset?.asset_type_code === 'drone' && returnDraft.flight_hours !== ''
        ? Number(returnDraft.flight_hours)
        : null,
    })
    if (returnError) {
      setError(returnError.message)
    } else {
      setReturning(null)
      setReturnDraft((current) => ({ ...current, notes: '', condition: 'good', location_id: '', flight_hours: '' }))
      setNotice('Regreso registrado. El estado y la disponibilidad del activo se actualizaron.')
      await loadData()
    }
    setSaving(false)
  }

  async function saveOperation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !orgId || !editingOperation) return
    if (operationEditDraft.started_at && operationEditDraft.ended_at
      && elapsedMinutes(operationEditDraft.started_at, operationEditDraft.ended_at) === null) {
      setError('La hora de fin debe ser igual o posterior a la hora de inicio.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    const updatedFlightMinutes = operationEditDraft.flight_hours === '' && operationEditDraft.flight_minutes === ''
      ? null
      : (Number(operationEditDraft.flight_hours || 0) * 60) + Number(operationEditDraft.flight_minutes || 0)
    const { data, error: updateError } = await supabase.from('operations').update({
      farm_id: operationEditDraft.farm_id,
      drone_asset_id: operationEditDraft.drone_asset_id || null,
      pilot_id: operationEditDraft.pilot_id || null,
      departure_at: editingOperation.status === 'completed'
        ? editingOperation.departure_at
        : operationEditDraft.started_at ? new Date(operationEditDraft.started_at).toISOString() : null,
      operation_ended_at: operationEditDraft.ended_at ? new Date(operationEditDraft.ended_at).toISOString() : null,
      takeoff_count: optionalNumber(operationEditDraft.takeoff_count),
      flight_time_minutes: updatedFlightMinutes,
      flight_time_seconds: updatedFlightMinutes === editingOperation.flight_time_minutes
        ? editingOperation.flight_time_seconds
        : updatedFlightMinutes === null ? null : updatedFlightMinutes * 60,
      volume_l_ha: optionalNumber(operationEditDraft.volume_l_ha),
      total_liters: optionalNumber(operationEditDraft.total_liters),
      mixture: operationEditDraft.mixture.trim() || null,
      area_ha: optionalNumber(operationEditDraft.area_ha),
      temperature_c: optionalNumber(operationEditDraft.temperature_c),
      relative_humidity: optionalNumber(operationEditDraft.relative_humidity),
      kp: optionalNumber(operationEditDraft.kp),
      speed_ms: optionalNumber(operationEditDraft.speed_ms),
      average_altitude_m: optionalNumber(operationEditDraft.average_altitude_m),
      supervisor_name: operationEditDraft.supervisor_name.trim() || null,
      equipper_name: operationEditDraft.equipper_name.trim() || null,
      municipality: operationEditDraft.municipality.trim() || null,
      field_location: operationEditDraft.field_location.trim() || null,
      notes: operationEditDraft.notes.trim() || null,
    }).eq('id', editingOperation.id).eq('org_id', orgId).select('id').maybeSingle()
    if (updateError) {
      setError(updateError.message)
    } else if (!data) {
      setError('No fue posible actualizar la operación. Verifica tus permisos.')
    } else {
      setEditingOperation(null)
      setNotice('Datos de la operación actualizados.')
      await loadData()
    }
    setSaving(false)
  }

  async function deleteOperation() {
    if (!supabase || !orgId || !deletingOperation) return
    setSaving(true)
    setError('')
    setNotice('')
    const { data: storagePaths, error: deleteError } = await supabase.rpc('delete_operation_with_history', {
      p_org_id: orgId,
      p_operation_id: deletingOperation.id,
    })
    if (deleteError) {
      setError(deleteError.message)
      setSaving(false)
      return
    }

    setDeletingOperation(null)
    let storageError = ''
    if (storagePaths?.length) {
      const { error: removeError } = await supabase.storage.from('sky-logic-private').remove(storagePaths)
      if (removeError) storageError = removeError.message
    }
    await loadData()
    setNotice(`Operación #${deletingOperation.operation_number} eliminada y horas de vuelo recalculadas.`)
    if (storageError) {
      setError(`La operación se eliminó, pero no se pudieron eliminar algunos archivos adjuntos: ${storageError}`)
    }
    setSaving(false)
  }

  return (
    <motion.section className="operations-page" initial={reduceMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <div className="operations-toolbar">
        <div className="operations-summary">
          <strong>{loading ? '…' : visibleOperations.length}</strong>
          <span>operaciones recientes</span>
        </div>
        <div className="operations-actions">
          <label className="operation-date-filter"><span>Desde</span><input aria-label="Fecha inicial de operaciones" type="date" value={startDate} max={endDate || undefined} onChange={(event) => setStartDate(event.target.value)} /></label>
          <label className="operation-date-filter"><span>Hasta</span><input aria-label="Fecha final de operaciones" type="date" value={endDate} min={startDate || undefined} onChange={(event) => setEndDate(event.target.value)} /></label>
          <select className="operation-date-order" aria-label="Ordenar operaciones por fecha" value={dateOrder} onChange={(event) => setDateOrder(event.target.value === 'oldest' ? 'oldest' : 'newest')}>
            <option value="newest">Más recientes</option>
            <option value="oldest">Más antiguas</option>
          </select>
          <input
            aria-label="Buscar operaciones"
            className="operations-search"
            placeholder="Buscar por número, finca o municipio"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button className="icon-button" type="button" aria-label="Actualizar operaciones" onClick={() => { setLoading(true); void loadData() }} disabled={loading}>
            <RefreshCw size={17} />
          </button>
          {canManage && (
            <>
              <button className="primary-button" type="button" onClick={() => setImportOpen(true)}><FileSpreadsheet size={16} /> Importar Excel</button>
              <button className="secondary-button" type="button" onClick={() => setFarmOpen(true)}><MapPin size={16} /> Nueva finca</button>
            </>
          )}
        </div>
      </div>

      {error && <div className="inline-error" role="alert"><AlertTriangle size={17} />{error}</div>}
      {notice && <div className="inline-success" role="status"><Check size={16} />{notice}</div>}

      {batteryStats.length > 0 && (
        <section className="battery-stats-panel" aria-label="Estadísticas de baterías">
          <div className="battery-stats-heading">
            <div><h2>Seguimiento de baterías</h2><p>Horas de vuelo acumuladas y último nivel registrado por batería.</p></div>
            <strong>{batteryStats.filter((battery) => battery.last_battery_level !== null && battery.last_battery_level < 20).length} alerta(s) bajo 20%</strong>
          </div>
          <div className="battery-stats-grid">
            {batteryStats.map((battery) => {
              const isLow = battery.last_battery_level !== null && battery.last_battery_level < 20
              return (
                <article className={`battery-stat-card${isLow ? ' battery-stat-low' : ''}`} key={battery.battery_asset_id}>
                  <strong>{battery.battery_name}</strong>
                  {battery.battery_serial_number && <span>SN: {battery.battery_serial_number}</span>}
                  <span>{Number(battery.flight_hours).toFixed(2)} h de vuelo</span>
                  <span className={isLow ? 'battery-level-low' : ''}>
                    {battery.last_battery_level === null ? 'Nivel sin registrar' : `Último nivel: ${battery.last_battery_level}%`}
                  </span>
                  {isLow && <span className="battery-level-low">Alerta: cargar antes del próximo vuelo</span>}
                </article>
              )
            })}
          </div>
        </section>
      )}

      {needsProfile && (
        <form className="profile-setup-card" onSubmit={(event) => void saveProfile(event)}>
          <div><strong>Completa tu perfil operativo</strong><p>Tu nombre aparecerá como responsable en las operaciones y devoluciones.</p></div>
          <input aria-label="Nombre para mostrar" required maxLength={100} placeholder="Nombre y apellido" value={profileName} onChange={(event) => setProfileName(event.target.value)} />
          <button className="primary-button" type="submit" disabled={saving}>{saving ? 'Guardando…' : 'Guardar perfil'}</button>
        </form>
      )}

      {loading ? (
        <div className="operations-empty"><span className="loading-spinner" />Cargando operaciones…</div>
      ) : visibleOperations.length === 0 ? (
        <div className="operations-empty">
          <span className="operations-empty-icon"><Truck size={23} /></span>
          <strong>{operations.length === 0 ? 'Aún no hay operaciones' : 'No encontramos coincidencias'}</strong>
          <p>{operations.length === 0 ? 'Los registros de operación aparecerán aquí.' : 'Prueba con otro número, finca o municipio.'}</p>
        </div>
      ) : (
        <div className="operations-list">
          {visibleOperations.map((operation, index) => {
            const listedAssets = assetsByOperation.get(operation.id) ?? []
            const segments = segmentsByOperation.get(operation.id) ?? []
            const returnedCount = listedAssets.filter((asset) => asset.returned_at).length
            const isExpanded = expandedOperationId === operation.id
            const flightTimeSeconds = operation.flight_time_seconds
              ?? (operation.flight_time_minutes !== null
                ? operation.flight_time_minutes * 60
                : segments.length ? segments.reduce((total, segment) => total + segment.flight_time_seconds, 0) : null)
            const areaMu = operation.area_mu
              ?? (segments.some((segment) => segment.area_mu !== null)
                ? segments.reduce((total, segment) => total + (segment.area_mu ?? 0), 0)
                : null)
            const totalAmount = operation.total_amount
              ?? (segments.some((segment) => segment.total_amount !== null)
                ? segments.reduce((total, segment) => total + (segment.total_amount ?? 0), 0)
                : null)
            return (
              <motion.article className="operation-card" key={operation.id} initial={reduceMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={reduceMotion ? { duration: 0 } : { delay: Math.min(index * 0.035, 0.2) }}>
                <div className="operation-card-header">
                  <button
                    className="operation-card-toggle"
                    type="button"
                    aria-expanded={isExpanded}
                    aria-controls={`operation-details-${operation.id}`}
                    aria-label={`${isExpanded ? 'Ocultar' : 'Ver'} detalles de la operación ${operation.operation_number}`}
                    onClick={() => setExpandedOperationId(isExpanded ? null : operation.id)}
                  >
                    <span className="operation-card-summary">
                      <span className={`operation-status status-${operation.status}`}>{operation.status === 'completed' ? 'Finalizada' : operation.status === 'cancelled' ? 'Cancelada' : 'En campo'}</span>
                      <span className="operation-card-title" role="heading" aria-level={2}>Operación #{operation.operation_number}</span>
                      <span className="operation-card-location"><MapPin size={14} />{farmNames.get(operation.farm_id) ?? 'Finca sin nombre'}{operation.municipality ? ` · ${operation.municipality}` : ''}</span>
                      {operation.field_location && <span className="operation-card-field">{operation.field_location}</span>}
                      <span className="operation-summary-metrics">
                        <span><Clock3 size={13} />{operation.drone_asset_id ? 'Inicio' : 'Salida'}: {formatDate(operation.departure_at ?? operation.created_at)}</span>
                        {flightTimeSeconds !== null && <span><Clock3 size={13} />Vuelo {formatDurationSeconds(flightTimeSeconds)}</span>}
                        {segments.length > 0 && <span>{segments.length} {segments.length === 1 ? 'tramo' : 'tramos'}</span>}
                        {areaMu !== null
                          ? <span>{formatMetric(areaMu)} Mu</span>
                          : operation.area_ha !== null && <span>{formatMetric(operation.area_ha)} ha</span>}
                        {totalAmount !== null
                          ? <span>{formatMetric(totalAmount)} {operation.amount_unit ?? segments.find((segment) => segment.amount_unit)?.amount_unit ?? 'L/Kg'}</span>
                          : operation.total_liters !== null && <span>{formatMetric(operation.total_liters)} L</span>}
                        {operation.task_type && <span>{operation.task_type}</span>}
                      </span>
                    </span>
                    <ChevronDown className={`operation-expand-icon ${isExpanded ? 'is-expanded' : ''}`} size={18} aria-hidden="true" />
                  </button>
                  <div className="operation-card-actions">
                    {canManage && operation.status !== 'cancelled' && <button className="operation-edit-button" type="button" onClick={() => {
                      setEditingOperation(operation)
                      setOperationEditDraft(operationEditDraftFrom(operation))
                      setError('')
                    }}>Editar</button>}
                    {canManage && <button className="operation-delete-button" type="button" aria-label={`Eliminar operación ${operation.operation_number}`} onClick={() => setDeletingOperation(operation)}><Trash2 size={14} />Eliminar</button>}
                  </div>
                </div>
                {isExpanded && (
                  <div className="operation-expanded-content" id={`operation-details-${operation.id}`}>
                    {(listedAssets.length > 0 || operation.drone_asset_id) && (
                      <div className="operation-assets-list">
                        {listedAssets.map((item) => (
                          <div className="operation-asset-row" key={item.id}>
                            <div className="operation-asset-name">
                              <span className={`asset-type-mark ${item.asset?.asset_type_code === 'drone' ? 'drone-mark' : ''}`}>{item.asset?.asset_type_code === 'drone' ? 'DR' : 'EQ'}</span>
                              <span><strong>{item.asset?.name ?? 'Activo'}</strong><small>{item.asset?.internal_code ?? item.asset_id.slice(0, 8)}</small></span>
                            </div>
                            {item.asset?.asset_type_code === 'drone' && (
                              <div className="operation-pilot-field">
                                <label htmlFor={`pilot-${item.id}`}>Piloto</label>
                                {canManage && !item.returned_at ? (
                                  <select
                                    id={`pilot-${item.id}`}
                                    value={item.pilot_id ?? ''}
                                    disabled={assigningPilotAssetId === item.id || !pilots.some((pilot) => pilot.active)}
                                    onChange={(event) => void assignPilot(item, event.target.value)}
                                  >
                                    <option value="">{pilots.some((pilot) => pilot.active) ? 'Selecciona piloto' : 'Registra un piloto primero'}</option>
                                    {pilots.filter((pilot) => pilot.active && (!busyPilotIds.includes(pilot.id) || pilot.id === item.pilot_id) || pilot.id === item.pilot_id).map((pilot) => (
                                      <option key={pilot.id} value={pilot.id}>{pilot.full_name}{!pilot.active ? ' (inactivo)' : busyPilotIds.includes(pilot.id) && pilot.id !== item.pilot_id ? ' (ocupado)' : ''}</option>
                                    ))}
                                  </select>
                                ) : (
                                  <strong>{item.pilot?.full_name ?? 'Sin piloto asignado'}</strong>
                                )}
                              </div>
                            )}
                            {item.returned_at ? (
                              <span className={`return-chip return-${item.return_condition ?? 'good'}`}>{returnConditions.find(({ code }) => code === item.return_condition)?.label ?? 'Recibido'} · {formatDate(item.returned_at)}</span>
                            ) : (
                              <div className="operation-return-action">
                                <span className="return-pending">Pendiente de regreso</span>
                                {canManage && <button className="text-button" type="button" onClick={() => { setReturnDraft((current) => ({ ...current, returned_by_user_id: userId, received_by_user_id: userId })); setReturning(item) }}>Registrar regreso <ChevronDown size={14} /></button>}
                              </div>
                            )}
                          </div>
                        ))}
                        {operation.drone_asset_id && (
                          <div className="operation-asset-row">
                            <div className="operation-asset-name">
                              <span className="asset-type-mark drone-mark">DR</span>
                              <span>
                                <strong>{relatedAssetsById[operation.drone_asset_id]?.name ?? 'Dron'}</strong>
                                <small>{relatedAssetsById[operation.drone_asset_id]?.internal_code ?? operation.drone_asset_id.slice(0, 8)}</small>
                              </span>
                            </div>
                            <div className="operation-pilot-field">
                              <label>Piloto</label>
                              <strong>{pilots.find(({ id }) => id === operation.pilot_id)?.full_name ?? 'Sin piloto'}</strong>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    {(operation.drone_asset_id || segments.length > 0) && (
                      <dl className="operation-record-details">
                        <div><dt>Duración</dt><dd>{operation.departure_at && operation.operation_ended_at ? formatDuration(elapsedMinutes(operation.departure_at, operation.operation_ended_at) ?? 0) : '—'}</dd></div>
                        {operation.takeoff_count !== null && <div><dt>Despegues</dt><dd>{operation.takeoff_count}</dd></div>}
                        {operation.flight_time_seconds !== null
                          ? <div><dt>Tiempo de vuelo</dt><dd>{formatDurationSeconds(operation.flight_time_seconds)}</dd></div>
                          : operation.flight_time_minutes !== null && <div><dt>Tiempo de vuelo</dt><dd>{formatDuration(operation.flight_time_minutes)}</dd></div>}
                        {operation.task_type && <div><dt>Tipo de tarea</dt><dd>{operation.task_type}</dd></div>}
                        {operation.area_mu !== null && <div><dt>Área fumigada</dt><dd>{operation.area_mu} Mu</dd></div>}
                        {operation.total_amount !== null && <div><dt>Cantidad aplicada</dt><dd>{operation.total_amount} {operation.amount_unit ?? 'L/Kg'}</dd></div>}
                        {operation.usage_per_mu !== null && <div><dt>Uso por Mu</dt><dd>{operation.usage_per_mu} L/Kg/Mu</dd></div>}
                        {operation.volume_l_ha !== null && <div><dt>Volumen</dt><dd>{operation.volume_l_ha} L/ha</dd></div>}
                        {operation.total_liters !== null && <div><dt>Litros totales</dt><dd>{operation.total_liters} L</dd></div>}
                        {operation.mixture && <div><dt>Mezcla</dt><dd>{operation.mixture}</dd></div>}
                        {operation.area_ha !== null && <div><dt>Área</dt><dd>{operation.area_ha} ha</dd></div>}
                        {operation.temperature_c !== null && <div><dt>Temperatura</dt><dd>{operation.temperature_c} °C</dd></div>}
                        {operation.relative_humidity !== null && <div><dt>Humedad relativa</dt><dd>{operation.relative_humidity}%</dd></div>}
                        {operation.kp !== null && <div><dt>KP</dt><dd>{operation.kp}</dd></div>}
                        {operation.speed_ms !== null && <div><dt>Velocidad</dt><dd>{operation.speed_ms} m/s</dd></div>}
                        {operation.average_altitude_m !== null && <div><dt>Altura promedio</dt><dd>{operation.average_altitude_m} m</dd></div>}
                        {operation.supervisor_name && <div><dt>Supervisor</dt><dd>{operation.supervisor_name}</dd></div>}
                        {operation.equipper_name && <div><dt>Equipador</dt><dd>{operation.equipper_name}</dd></div>}
                      </dl>
                    )}
                    {segments.length > 0 && (
                      <section className="operation-segment-list" aria-label="Detalle de tramos">
                        <div className="operation-segment-heading">
                          <h3>Detalle de vuelos</h3>
                          <p>{segments.length} {segments.length === 1 ? 'tramo registrado' : 'tramos registrados'} en esta operación</p>
                        </div>
                        {segments.map((segment) => (
                          <article className="operation-segment-card" key={segment.id}>
                            <header>
                              <div><strong>Tramo {segment.segment_number}</strong>{segment.task_type && <span>{segment.task_type}</span>}</div>
                              <strong>{formatDurationSeconds(segment.flight_time_seconds)}</strong>
                            </header>
                            <p className="operation-segment-time">{formatDate(segment.started_at)} — {formatDate(segment.ended_at)}</p>
                            <dl className="operation-segment-metrics">
                              {segment.area_mu !== null && <div><dt>Área fumigada</dt><dd>{formatMetric(segment.area_mu)} Mu</dd></div>}
                              {segment.total_amount !== null && <div><dt>Cantidad aplicada</dt><dd>{formatMetric(segment.total_amount)} {segment.amount_unit ?? 'L/Kg'}</dd></div>}
                              {segment.usage_per_mu !== null && <div><dt>Uso por área</dt><dd>{formatMetric(segment.usage_per_mu)} L/Kg/Mu</dd></div>}
                            </dl>
                            <dl className="operation-segment-details">
                              {segment.drone_asset_id && <div><dt>Dron</dt><dd>{relatedAssetsById[segment.drone_asset_id]?.name ?? 'Registrado'}</dd></div>}
                              {segment.pilot_id && <div><dt>Piloto</dt><dd>{pilots.find((pilot) => pilot.id === segment.pilot_id)?.full_name ?? 'Registrado'}</dd></div>}
                              {segment.battery_serial_number && <div><dt>Batería</dt><dd>{segment.battery_serial_number}</dd></div>}
                              {(segment.battery_start_level !== null || segment.battery_end_level !== null) && <div><dt>Nivel de batería</dt><dd>
                                {segment.battery_start_level !== null && <span>Inicio {segment.battery_start_level}%</span>}
                                {segment.battery_end_level !== null && <span className={segment.battery_end_level < 20 ? 'battery-level-low' : ''}>
                                  {segment.battery_end_level < 20 && <AlertTriangle size={12} aria-label="Nivel bajo" />}
                                  Fin {segment.battery_end_level}%
                                </span>}
                              </dd></div>}
                              {segment.speed_ms !== null && <div><dt>Velocidad</dt><dd>{formatMetric(segment.speed_ms)} m/s</dd></div>}
                              {segment.height_m !== null && <div><dt>Altura</dt><dd>{formatMetric(segment.height_m)} m</dd></div>}
                              {segment.row_spacing !== null && <div><dt>Espaciamiento</dt><dd>{formatMetric(segment.row_spacing)}</dd></div>}
                              {segment.body_code && <div><dt>Body Code</dt><dd>{segment.body_code}</dd></div>}
                              {segment.plot_id && <div><dt>Plot ID</dt><dd>{segment.plot_id}</dd></div>}
                            </dl>
                          </article>
                        ))}
                      </section>
                    )}
                    <div className="operation-card-footer">
                      <span>{segments.length ? 'Operación importada desde Excel' : operation.drone_asset_id ? 'Registro de operación' : `${returnedCount} de ${listedAssets.length} activos recibidos`}</span>
                      {(operation.operation_ended_at ?? operation.returned_at) && <span>Finalizó {formatDate(operation.operation_ended_at ?? operation.returned_at)}</span>}
                    </div>
                  </div>
                )}
              </motion.article>
            )
          })}
        </div>
      )}

      <AnimatePresence>
        {farmOpen && (
          <Modal title="Registrar finca" onClose={() => setFarmOpen(false)}>
            <form className="operation-form" onSubmit={(event) => void createFarm(event)}>
              <label>Nombre de la finca<input autoFocus required maxLength={120} value={farmDraft.name} onChange={(event) => setFarmDraft((current) => ({ ...current, name: event.target.value }))} /></label>
              <label>Municipio<input maxLength={100} value={farmDraft.municipality} onChange={(event) => setFarmDraft((current) => ({ ...current, municipality: event.target.value }))} /></label>
              <div className="operation-form-footer"><button className="secondary-button" type="button" onClick={() => setFarmOpen(false)}>Cancelar</button><button className="primary-button" type="submit" disabled={saving}>{saving ? 'Guardando…' : 'Guardar finca'}</button></div>
            </form>
          </Modal>
        )}
        {editingOperation && (
          <Modal title={`Editar operación #${editingOperation.operation_number}`} onClose={() => setEditingOperation(null)}>
            <form className="operation-form" onSubmit={(event) => void saveOperation(event)}>
              <label>Finca<select required value={operationEditDraft.farm_id} onChange={(event) => {
                const farm = farms.find(({ id }) => id === event.target.value)
                setOperationEditDraft((current) => ({ ...current, farm_id: event.target.value, municipality: farm?.municipality ?? current.municipality }))
              }}>{farms.filter((farm) => farm.active || farm.id === operationEditDraft.farm_id).map((farm) => <option key={farm.id} value={farm.id}>{farm.name}{farm.municipality ? ` · ${farm.municipality}` : ''}{farm.active ? '' : ' · inactiva'}</option>)}</select></label>
              <div className="operation-form-grid">
                <label>Dron<select value={operationEditDraft.drone_asset_id} onChange={(event) => setOperationEditDraft((current) => ({ ...current, drone_asset_id: event.target.value }))}>
                  <option value="">Sin dron</option>
                  {operationEditDraft.drone_asset_id && !drones.some(({ id }) => id === operationEditDraft.drone_asset_id) && <option value={operationEditDraft.drone_asset_id}>{relatedAssetsById[operationEditDraft.drone_asset_id]?.name ?? 'Dron actual'} · no disponible</option>}
                  {drones.map((drone) => <option key={drone.id} value={drone.id}>{drone.name} · {drone.internal_code}</option>)}
                </select></label>
                <label>Piloto<select value={operationEditDraft.pilot_id} onChange={(event) => setOperationEditDraft((current) => ({ ...current, pilot_id: event.target.value }))}>
                  <option value="">Sin piloto</option>
                  {operationEditDraft.pilot_id && !activePilots.some(({ id }) => id === operationEditDraft.pilot_id) && <option value={operationEditDraft.pilot_id}>{pilots.find(({ id }) => id === operationEditDraft.pilot_id)?.full_name ?? 'Piloto actual'} · inactivo</option>}
                  {activePilots.map((pilot) => <option key={pilot.id} value={pilot.id}>{pilot.full_name}</option>)}
                </select></label>
              </div>
              <div className="operation-form-grid">
                <label>Inicio de la operación<input type="datetime-local" value={operationEditDraft.started_at} disabled={editingOperation.status === 'completed'} onChange={(event) => setOperationEditDraft((current) => ({ ...current, started_at: event.target.value }))} /></label>
                <label>Fin de la operación<input type="datetime-local" min={operationEditDraft.started_at || undefined} value={operationEditDraft.ended_at} onChange={(event) => setOperationEditDraft((current) => ({ ...current, ended_at: event.target.value }))} /></label>
              </div>
              {editingOperation.status === 'completed' && <p className="form-hint">El inicio de una operación finalizada se conserva para mantener la trazabilidad.</p>}
              <label className="operation-calculated-duration">Duración calculada<span>{elapsedMinutes(operationEditDraft.started_at, operationEditDraft.ended_at) === null ? 'Ingresa un inicio y un fin válidos' : formatDuration(elapsedMinutes(operationEditDraft.started_at, operationEditDraft.ended_at) ?? 0)}</span></label>
              <label>Número de despegues<input type="number" min="0" step="1" value={operationEditDraft.takeoff_count} onChange={(event) => setOperationEditDraft((current) => ({ ...current, takeoff_count: event.target.value }))} /></label>
              <div className="flight-duration-field">
                <span>Tiempo de vuelo</span>
                <div className="operation-form-grid">
                  <label>Horas<input type="number" min="0" step="1" value={operationEditDraft.flight_hours} onChange={(event) => setOperationEditDraft((current) => ({ ...current, flight_hours: event.target.value }))} /></label>
                  <label>Minutos<input type="number" min="0" max="59" step="1" value={operationEditDraft.flight_minutes} onChange={(event) => setOperationEditDraft((current) => ({ ...current, flight_minutes: event.target.value }))} /></label>
                </div>
              </div>
              <div className="operation-form-grid">
                <label>Volumen (L/ha)<input type="number" min="0" step="any" value={operationEditDraft.volume_l_ha} onChange={(event) => setOperationEditDraft((current) => ({ ...current, volume_l_ha: event.target.value }))} /></label>
                <label>Litros totales<input type="number" min="0" step="any" value={operationEditDraft.total_liters} onChange={(event) => setOperationEditDraft((current) => ({ ...current, total_liters: event.target.value }))} /></label>
              </div>
              <label>Mezcla<input value={operationEditDraft.mixture} onChange={(event) => setOperationEditDraft((current) => ({ ...current, mixture: event.target.value }))} /></label>
              <div className="operation-form-grid">
                <label>Área realizada (ha)<input type="number" min="0" step="any" value={operationEditDraft.area_ha} onChange={(event) => setOperationEditDraft((current) => ({ ...current, area_ha: event.target.value }))} /></label>
                <label>Temperatura (°C)<input type="number" step="any" value={operationEditDraft.temperature_c} onChange={(event) => setOperationEditDraft((current) => ({ ...current, temperature_c: event.target.value }))} /></label>
              </div>
              <div className="operation-form-grid">
                <label>Humedad relativa (%)<input type="number" min="0" max="100" step="any" value={operationEditDraft.relative_humidity} onChange={(event) => setOperationEditDraft((current) => ({ ...current, relative_humidity: event.target.value }))} /></label>
                <label>KP<input type="number" min="0" step="any" value={operationEditDraft.kp} onChange={(event) => setOperationEditDraft((current) => ({ ...current, kp: event.target.value }))} /></label>
              </div>
              <div className="operation-form-grid">
                <label>Velocidad (m/s)<input type="number" min="0" step="any" value={operationEditDraft.speed_ms} onChange={(event) => setOperationEditDraft((current) => ({ ...current, speed_ms: event.target.value }))} /></label>
                <label>Altura promedio (m)<input type="number" min="0" step="any" value={operationEditDraft.average_altitude_m} onChange={(event) => setOperationEditDraft((current) => ({ ...current, average_altitude_m: event.target.value }))} /></label>
              </div>
              <div className="operation-form-grid">
                <label>Supervisor<input maxLength={150} value={operationEditDraft.supervisor_name} onChange={(event) => setOperationEditDraft((current) => ({ ...current, supervisor_name: event.target.value }))} /></label>
                <label>Equipador<input maxLength={150} value={operationEditDraft.equipper_name} onChange={(event) => setOperationEditDraft((current) => ({ ...current, equipper_name: event.target.value }))} /></label>
              </div>
              <div className="operation-form-grid"><label>Municipio<input value={operationEditDraft.municipality} onChange={(event) => setOperationEditDraft((current) => ({ ...current, municipality: event.target.value }))} /></label><label>Ubicación en finca<input value={operationEditDraft.field_location} onChange={(event) => setOperationEditDraft((current) => ({ ...current, field_location: event.target.value }))} /></label></div>
              <label>Observaciones<textarea rows={3} value={operationEditDraft.notes} onChange={(event) => setOperationEditDraft((current) => ({ ...current, notes: event.target.value }))} /></label>
              {error && <div className="inline-error" role="alert"><AlertTriangle size={16} />{error}</div>}
              <p className="form-hint">El estado y los registros de activos se conservan para mantener la trazabilidad.</p>
              <div className="operation-form-footer"><button className="secondary-button" type="button" onClick={() => setEditingOperation(null)}>Cancelar</button><button className="primary-button" type="submit" disabled={saving}>{saving ? 'Guardando…' : 'Guardar cambios'}</button></div>
            </form>
          </Modal>
        )}
        {deletingOperation && (
          <Modal title={`Eliminar operación #${deletingOperation.operation_number}`} onClose={() => { if (!saving) setDeletingOperation(null) }}>
            <div className="operation-form">
              <p>Se eliminarán permanentemente esta operación, sus vuelos, los registros de asignación y sus adjuntos. Las horas acumuladas de los drones se recalcularán; los eventos de auditoría se conservarán.</p>
              <p className="operation-delete-warning">No se puede eliminar mientras algún activo figure pendiente de regreso. Primero registra su devolución.</p>
              <div className="operation-form-footer">
                <button className="secondary-button" type="button" onClick={() => setDeletingOperation(null)} disabled={saving}>Cancelar</button>
                <button className="operation-delete-confirm" type="button" onClick={() => void deleteOperation()} disabled={saving}>{saving ? 'Eliminando…' : <><Trash2 size={15} /> Eliminar definitivamente</>}</button>
              </div>
            </div>
          </Modal>
        )}
        {returning && (
          <Modal title={`Recibir ${returning.asset?.name ?? 'activo'}`} onClose={() => setReturning(null)}>
            <form className="operation-form" onSubmit={(event) => void returnAsset(event)}>
              <label>Condición al regreso<select required value={returnDraft.condition} onChange={(event) => setReturnDraft((current) => ({ ...current, condition: event.target.value }))}>{returnConditions.map((condition) => <option key={condition.code} value={condition.code}>{condition.label}</option>)}</select></label>
              <label>Ubicación de regreso<select value={returnDraft.location_id} onChange={(event) => setReturnDraft((current) => ({ ...current, location_id: event.target.value }))}><option value="">Mantener ubicación actual</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
              {returning.asset?.asset_type_code === 'drone' && (
                <label>Horas de vuelo en esta operación<input type="number" min="0" step="0.01" required value={returnDraft.flight_hours} onChange={(event) => setReturnDraft((current) => ({ ...current, flight_hours: event.target.value }))} placeholder="Ej. 2.5" /><span className="form-hint">Se sumarán automáticamente al total de horas del dron.</span></label>
              )}
              <PeopleFields members={members} values={{ returned_by_user_id: returnDraft.returned_by_user_id, received_by_user_id: returnDraft.received_by_user_id }} onChange={(key, value) => setReturnDraft((current) => ({ ...current, [key === 'returned_by_user_id' ? 'returned_by_user_id' : 'received_by_user_id']: value }))} returning />
              <label>Observaciones<textarea rows={3} value={returnDraft.notes} onChange={(event) => setReturnDraft((current) => ({ ...current, notes: event.target.value }))} /></label>
              <div className="operation-form-footer"><button className="secondary-button" type="button" onClick={() => setReturning(null)}>Cancelar</button><button className="primary-button" type="submit" disabled={saving}>{saving ? 'Registrando…' : 'Confirmar regreso'}</button></div>
            </form>
          </Modal>
        )}
        {importOpen && (
          <ExcelOperationsImport
            orgId={orgId}
            onClose={() => setImportOpen(false)}
            onImported={(count) => {
              setImportOpen(false)
              setNotice(`${count} operación(es) importada(s) correctamente.`)
              setLoading(true)
              void loadData()
            }}
          />
        )}
      </AnimatePresence>
      {!currentUser && !loading && <p className="form-hint">Crea tu perfil para que tu nombre aparezca en los registros de operación.</p>}
    </motion.section>
  )
}

function PeopleFields({
  members,
  values,
  onChange,
  returning = false,
}: {
  members: Member[]
  values: Record<string, string | string[] | Record<string, string>>
  onChange: (key: string, value: string) => void
  returning?: boolean
}) {
  const fields = returning
    ? [['returned_by_user_id', 'Entrega'], ['received_by_user_id', 'Recibe']]
    : [['operator_user_id', 'Operador de cuenta'], ['responsible_user_id', 'Responsable'], ['delivered_by_user_id', 'Entrega'], ['received_by_user_id', 'Recibe']]
  return (
    <div className="people-fields-grid">
      {fields.map(([key, label]) => (
        <label key={key}>{label}<select required value={typeof values[key] === 'string' ? values[key] : ''} onChange={(event) => onChange(key, event.target.value)}><option value="">Selecciona una persona</option>{members.map((member) => <option key={member.user_id} value={member.user_id}>{member.display_name}</option>)}</select></label>
      ))}
    </div>
  )
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  const reduceMotion = useReducedMotion()
  return (
    <motion.div className="operation-modal-backdrop" role="presentation" initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={reduceMotion ? undefined : { opacity: 0 }} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <motion.section className="operation-modal" role="dialog" aria-modal="true" aria-label={title} initial={reduceMotion ? false : { opacity: 0, y: 14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={reduceMotion ? undefined : { opacity: 0, y: 10, scale: 0.98 }}>
        <div className="operation-modal-heading"><div><span className="eyebrow">SKY LOGIC · OPERACIONES</span><h2>{title}</h2></div><button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose}><X size={18} /></button></div>
        {children}
      </motion.section>
    </motion.div>
  )
}
