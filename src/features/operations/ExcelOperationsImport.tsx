import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, FileSpreadsheet, Upload, X } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { supabase } from '../../lib/supabase'
import {
  mapKnownAircraft,
  normalizeAircraftName,
  parseFlightWorkbook,
  workbookSha256,
} from './excelImport'
import type { FlightOperationDraft } from './excelImport'

type Drone = { id: string; internal_code: string; name: string }

type Props = {
  orgId: string
  onClose: () => void
  onImported: (count: number) => void
}

function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60
  return `${minutes}:${String(remainingSeconds).padStart(2, '0')}`
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium' }).format(new Date(`${value}T12:00:00`))
}

function resolveDroneId(
  aircraftName: string | null,
  drones: Drone[],
  manualMappings: Record<string, string>,
) {
  if (!aircraftName) return null
  return mapKnownAircraft(aircraftName, drones) ?? manualMappings[normalizeAircraftName(aircraftName)] ?? null
}

export function ExcelOperationsImport({ orgId, onClose, onImported }: Props) {
  const reduceMotion = useReducedMotion()
  const [drones, setDrones] = useState<Drone[]>([])
  const [loadingDrones, setLoadingDrones] = useState(true)
  const [file, setFile] = useState<File | null>(null)
  const [importHash, setImportHash] = useState('')
  const [operations, setOperations] = useState<FlightOperationDraft[]>([])
  const [skippedRows, setSkippedRows] = useState<number[]>([])
  const [lowBatteryRows, setLowBatteryRows] = useState<number[]>([])
  const [manualMappings, setManualMappings] = useState<Record<string, string>>({})
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [duplicateImport, setDuplicateImport] = useState(false)
  const [importRecordReleased, setImportRecordReleased] = useState(false)

  useEffect(() => {
    let active = true
    async function loadDrones() {
      if (!supabase) {
        setError('No hay conexión con la base de datos.')
        setLoadingDrones(false)
        return
      }
      const { data, error: dronesError } = await supabase
        .from('assets')
        .select('id, internal_code, name')
        .eq('org_id', orgId)
        .eq('asset_type_code', 'drone')
        .eq('active', true)
        .order('internal_code')
      if (!active) return
      if (dronesError) setError(dronesError.message)
      else setDrones(data ?? [])
      setLoadingDrones(false)
    }
    void loadDrones()
    return () => { active = false }
  }, [orgId])

  const aircraftNames = useMemo(() => [...new Set(
    operations.flatMap((operation) => operation.segments
      .map((segment) => segment.aircraftName)
      .filter((name): name is string => Boolean(name))),
  )], [operations])
  const unmappedAircraft = aircraftNames.filter((name) =>
    !mapKnownAircraft(name, drones) && !manualMappings[normalizeAircraftName(name)])
  const unresolvedLowBattery = lowBatteryRows.length

  async function handleFileChange(selectedFile: File | undefined) {
    if (!selectedFile) return
    setFile(null)
    setOperations([])
    setSkippedRows([])
    setLowBatteryRows([])
    setManualMappings({})
    setImportHash('')
    setError('')
    setDuplicateImport(false)
    setImportRecordReleased(false)
    setReading(true)
    try {
      const [parsed, hash] = await Promise.all([
        parseFlightWorkbook(selectedFile),
        workbookSha256(selectedFile),
      ])
      setFile(selectedFile)
      setOperations(parsed.operations)
      setSkippedRows(parsed.skippedRows)
      setLowBatteryRows(parsed.lowBatteryRows)
      setImportHash(hash)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No fue posible leer el archivo Excel.')
    } finally {
      setReading(false)
    }
  }

  async function importWorkbook() {
    if (!supabase || !file || !operations.length || !importHash) return
    if (unmappedAircraft.length) {
      setError(`Asigna un dron a: ${unmappedAircraft.join(', ')}.`)
      return
    }
    setSaving(true)
    setError('')
    setDuplicateImport(false)
    setImportRecordReleased(false)
    const payload = operations.map((operation) => ({
      farmName: operation.farmName,
      farmAreaHa: operation.farmAreaHa,
      startedAt: operation.startedAt,
      endedAt: operation.endedAt,
      taskType: operation.taskType,
      areaMu: operation.areaMu,
      totalAmount: operation.totalAmount,
      amountUnit: operation.amountUnit,
      usagePerMu: operation.usagePerMu,
      segments: operation.segments.map((segment) => ({
        startedAt: segment.startedAt,
        endedAt: segment.endedAt,
        flightTimeSeconds: segment.flightTimeSeconds,
        taskType: segment.taskType,
        areaMu: segment.areaMu,
        totalAmount: segment.totalAmount,
        amountUnit: segment.amountUnit,
        usagePerMu: segment.usagePerMu,
        droneAssetId: resolveDroneId(segment.aircraftName, drones, manualMappings),
        pilotName: segment.pilotName,
        batterySerialNumber: segment.batterySerialNumber,
        batteryStartLevel: segment.batteryStartLevel,
        batteryEndLevel: segment.batteryEndLevel,
        speedMs: segment.speedMs,
        heightM: segment.heightM,
        rowSpacing: segment.rowSpacing,
        bodyCode: segment.bodyCode,
        plotId: segment.plotId,
      })),
    }))
    try {
      const { data, error: importError } = await supabase.rpc('import_excel_operations', {
        p_org_id: orgId,
        p_import_hash: importHash,
        p_source_filename: file.name,
        p_operations: payload,
      })
      if (importError) {
        const isDuplicate = importError.message.includes('This workbook has already been imported')
        setDuplicateImport(isDuplicate)
        setError(isDuplicate ? 'Este archivo ya tiene un registro de importación.' : importError.message)
      }
      else if (data === null) setError('La base de datos no confirmó la importación.')
      else onImported(data)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No fue posible importar el archivo.')
    } finally {
      setSaving(false)
    }
  }

  async function releaseDuplicateImport() {
    if (!supabase || !importHash) return
    const confirmed = window.confirm(
      'Esto solo elimina la marca anti-duplicados de este archivo. Si sus operaciones aún existen, volver a importarlo las duplicará. ¿Confirmas que ya las eliminaste?',
    )
    if (!confirmed) return

    setSaving(true)
    setError('')
    try {
      const { data, error: releaseError } = await supabase.rpc('release_excel_operation_import', {
        p_org_id: orgId,
        p_import_hash: importHash,
      })
      if (releaseError) setError(releaseError.message)
      else if (!data) setError('No se encontró el registro de importación de este archivo.')
      else {
        setDuplicateImport(false)
        setImportRecordReleased(true)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No fue posible liberar el registro de importación.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <AnimatePresence>
      <motion.div
        className="operation-modal-backdrop"
        role="presentation"
        initial={reduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={reduceMotion ? undefined : { opacity: 0 }}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !saving) onClose()
        }}
      >
        <motion.section
          className="operation-modal excel-import-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="excel-import-title"
          initial={reduceMotion ? false : { opacity: 0, y: 12, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduceMotion ? undefined : { opacity: 0, y: 8, scale: 0.98 }}
        >
          <div className="operation-modal-heading">
            <div>
              <span className="eyebrow">IMPORTACIÓN DE VUELOS</span>
              <h2 id="excel-import-title">Cargar operaciones desde Excel</h2>
            </div>
            <button className="icon-button" type="button" aria-label="Cerrar importación" onClick={onClose} disabled={saving}><X size={18} /></button>
          </div>

          <p className="excel-import-explanation">
            Cada fila será un tramo. Los tramos con la misma ubicación y fecha se agrupan en una operación;
            el área se conserva en Mu y se guarda cada tramo para sus estadísticas. Las cantidades se muestran
            como L/Kg porque el archivo no identifica cuál de las dos unidades aplica.
          </p>

          <label className="excel-file-picker">
            <FileSpreadsheet size={22} />
            <span>{file ? file.name : 'Selecciona un archivo .xlsx'}</span>
            <input
              type="file"
              accept=".xlsx"
              aria-label="Seleccionar archivo Excel"
              disabled={reading || saving}
              onChange={(event) => void handleFileChange(event.target.files?.[0])}
            />
            <Upload size={15} />
          </label>

          {reading && <div className="form-hint">Leyendo y validando el archivo…</div>}
          {error && <div className="form-error" role="alert"><AlertTriangle size={15} />{error}</div>}
          {duplicateImport && (
            <div className="excel-import-duplicate">
              <p>Si ya eliminaste las operaciones de este Excel, puedes liberar su registro para volver a importarlo.</p>
              <button className="secondary-button" type="button" onClick={() => void releaseDuplicateImport()} disabled={saving}>
                Liberar registro de este archivo
              </button>
            </div>
          )}
          {importRecordReleased && <div className="form-hint">Registro liberado. Presiona “Importar operaciones” para volver a cargar el archivo.</div>}

          {operations.length > 0 && (
            <>
              <div className="excel-import-summary">
                <span><strong>{operations.length}</strong> operaciones</span>
                <span><strong>{operations.reduce((total, operation) => total + operation.segments.length, 0)}</strong> tramos</span>
                {skippedRows.length > 0 && <span><strong>{skippedRows.length}</strong> filas omitidas</span>}
              </div>

              {unmappedAircraft.length > 0 && (
                <div className="excel-aircraft-mappings">
                  <strong>Asigna los nombres de dron no reconocidos</strong>
                  {!loadingDrones && !drones.length && <p className="form-hint">No hay drones activos registrados para asignar. Registra o activa un dron antes de importar.</p>}
                  {unmappedAircraft.map((name) => (
                    <label key={name}>
                      <span>{name}</span>
                      <select
                        required
                        value={manualMappings[normalizeAircraftName(name)] ?? ''}
                        onChange={(event) => setManualMappings((current) => ({
                          ...current,
                          [normalizeAircraftName(name)]: event.target.value,
                        }))}
                      >
                        <option value="">Selecciona un dron registrado</option>
                        {drones.map((drone) => <option key={drone.id} value={drone.id}>{drone.name} · {drone.internal_code}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              )}

              {unresolvedLowBattery > 0 && (
                <div className="inline-error excel-battery-warning" role="alert">
                  <AlertTriangle size={16} />
                  {unresolvedLowBattery} tramo(s) terminan con menos del 20% de batería; quedarán marcados para seguimiento.
                </div>
              )}
              {skippedRows.length > 0 && (
                <div className="form-hint">Se omitieron las filas {skippedRows.join(', ')} porque no tienen Location o Flight time válidos.</div>
              )}

              <div className="excel-import-preview">
                <table>
                  <thead><tr><th>Ubicación</th><th>Fecha</th><th>Tramos</th><th>Área fumigada</th><th>Tiempo vuelo</th></tr></thead>
                  <tbody>
                    {operations.slice(0, 8).map((operation) => (
                      <tr key={operation.key}>
                        <td title={operation.farmName}>{operation.farmName}</td>
                        <td>{dateLabel(operation.operationDate)}</td>
                        <td>{operation.segments.length}</td>
                        <td>{operation.areaMu === null ? '—' : `${operation.areaMu.toFixed(2)} Mu`}</td>
                        <td>{formatDuration(operation.flightTimeSeconds)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {operations.length > 8 && <span className="form-hint">Vista previa de 8 de {operations.length} operaciones.</span>}
              </div>
            </>
          )}

          <div className="operation-form-footer">
            <button className="secondary-button" type="button" onClick={onClose} disabled={saving}>Cancelar</button>
            <button
              className="primary-button"
              type="button"
              onClick={() => void importWorkbook()}
              disabled={saving || reading || loadingDrones || !operations.length || unmappedAircraft.length > 0 || duplicateImport}
            >
              {saving ? 'Importando…' : <><Check size={15} /> Importar operaciones</>}
            </button>
          </div>
        </motion.section>
      </motion.div>
    </AnimatePresence>
  )
}
