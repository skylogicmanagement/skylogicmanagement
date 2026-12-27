import { strFromU8, unzipSync } from 'fflate'

export type FlightSegmentDraft = {
  operationDate: string
  startedAt: string
  endedAt: string
  flightTimeSeconds: number
  taskType: string | null
  areaMu: number | null
  totalAmount: number | null
  amountUnit: string | null
  usagePerMu: number | null
  aircraftName: string | null
  pilotName: string | null
  batterySerialNumber: string | null
  batteryStartLevel: number | null
  batteryEndLevel: number | null
  speedMs: number | null
  heightM: number | null
  rowSpacing: number | null
  bodyCode: string | null
  plotId: string | null
}

export type FlightOperationDraft = {
  key: string
  farmName: string
  operationDate: string
  startedAt: string
  endedAt: string
  taskType: string | null
  areaMu: number | null
  totalAmount: number | null
  amountUnit: string | null
  usagePerMu: number | null
  farmAreaHa: number | null
  flightTimeSeconds: number
  segments: FlightSegmentDraft[]
}

type ImportResult = {
  operations: FlightOperationDraft[]
  skippedRows: number[]
  lowBatteryRows: number[]
}

function normalizedHeader(value: unknown) {
  return String(value ?? '').toLocaleLowerCase().replace(/[^a-z0-9]/g, '')
}

function text(value: unknown) {
  if (value === null || value === undefined || value instanceof Date) return ''
  return String(value).trim()
}

function optionalText(value: unknown) {
  return text(value) || null
}

function optionalNumber(value: unknown) {
  if (value === null || value === undefined || value === '') return null
  const numericText = typeof value === 'string' ? value.replace(',', '.').trim() : value
  if (numericText === '') return null
  const parsed = typeof numericText === 'number' ? numericText : Number(numericText)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

function durationSeconds(value: unknown) {
  if (value instanceof Date) {
    return value.getUTCHours() * 3600 + value.getUTCMinutes() * 60 + value.getUTCSeconds()
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null
    return Math.round(value < 1 ? value * 86_400 : value)
  }
  const candidate = text(value)
  const match = candidate.match(/^(\d+):([0-5]?\d)(?::([0-5]?\d))?$/)
  if (!match) return null
  if (match[3] !== undefined) return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
  return Number(match[1]) * 60 + Number(match[2])
}

function timestampParts(value: unknown): { operationDate: string; timestamp: string } | null {
  if (value instanceof Date) {
    const date = value.toISOString().slice(0, 19)
    const timestamp = new Date(`${date.replace('T', ' ')}-05:00`)
    return {
      operationDate: date.slice(0, 10),
      timestamp: Number.isNaN(timestamp.getTime()) ? date : timestamp.toISOString(),
    }
  }
  const candidate = text(value)
  const localMatch = candidate.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2}:\d{2})(?:\.(\d+))?$/)
  if (localMatch) {
    const operationDate = localMatch[1]
    const clock = `${localMatch[2].padStart(8, '0')}${localMatch[3] ? `.${localMatch[3]}` : ''}`
    const timestamp = new Date(`${operationDate}T${clock}-05:00`)
    if (!Number.isNaN(timestamp.getTime())) return { operationDate, timestamp: timestamp.toISOString() }
  }
  const parsed = new Date(candidate)
  if (Number.isNaN(parsed.getTime())) return null
  const operationDate = candidate.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? parsed.toISOString().slice(0, 10)
  return { operationDate, timestamp: parsed.toISOString() }
}

function flightInterval(value: unknown, duration: number | null) {
  if (value instanceof Date) {
    const start = timestampParts(value)
    if (!start) return null
    const seconds = duration ?? 0
    return {
      operationDate: start.operationDate,
      startedAt: start.timestamp,
      endedAt: new Date(new Date(start.timestamp).getTime() + seconds * 1000).toISOString(),
      durationSeconds: seconds,
    }
  }

  const candidate = text(value)
  const range = candidate.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2}:\d{2})\s*-\s*(\d{1,2}:\d{2}:\d{2})$/)
  if (range) {
    const operationDate = range[1]
    const makeTimestamp = (clock: string) => {
      const timestamp = new Date(`${operationDate}T${clock.padStart(8, '0')}-05:00`)
      return timestamp.toISOString()
    }
    const startedAt = makeTimestamp(range[2])
    let endedAt = makeTimestamp(range[3])
    if (new Date(endedAt).getTime() < new Date(startedAt).getTime()) {
      endedAt = new Date(new Date(endedAt).getTime() + 86_400_000).toISOString()
    }
    const intervalSeconds = Math.round((new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000)
    return {
      operationDate,
      startedAt,
      endedAt,
      durationSeconds: duration ?? intervalSeconds,
    }
  }

  const start = timestampParts(value)
  if (!start) return null
  const seconds = duration ?? 0
  return {
    operationDate: start.operationDate,
    startedAt: start.timestamp,
    endedAt: new Date(new Date(start.timestamp).getTime() + seconds * 1000).toISOString(),
    durationSeconds: seconds,
  }
}

function fieldIndex(headers: string[], names: string[]) {
  return headers.findIndex((header) => names.includes(header))
}

function parseXml(source: string, label: string) {
  const document = new DOMParser().parseFromString(source, 'application/xml')
  if (document.getElementsByTagName('parsererror').length) {
    throw new Error(`El archivo Excel contiene XML inválido en ${label}.`)
  }
  return document
}

function resolveZipPath(base: string, target: string) {
  const parts = (target.startsWith('/') ? target.slice(1) : `${base}/${target}`).split('/')
  const resolved: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') resolved.pop()
    else resolved.push(part)
  }
  return resolved.join('/')
}

function readWorkbookRows(fileBytes: Uint8Array) {
  const archive = unzipSync(fileBytes)
  const readXml = (path: string) => {
    const data = archive[path]
    return data ? parseXml(strFromU8(data), path) : null
  }
  const workbook = readXml('xl/workbook.xml')
  const relationships = readXml('xl/_rels/workbook.xml.rels')
  const firstSheet = workbook?.getElementsByTagName('sheet')[0]
  const relationshipId = firstSheet?.getAttribute('r:id')
  const relationship = relationships
    ? [...relationships.getElementsByTagName('Relationship')].find((item) => item.getAttribute('Id') === relationshipId)
    : undefined
  const sheetPath = relationship ? resolveZipPath('xl', relationship.getAttribute('Target') ?? '') : ''
  const sheet = sheetPath ? readXml(sheetPath) : null
  if (!sheet) throw new Error('No fue posible encontrar la primera hoja del Excel.')

  const sharedStringsDocument = readXml('xl/sharedStrings.xml')
  const sharedStrings = sharedStringsDocument
    ? [...sharedStringsDocument.getElementsByTagName('si')].map((item) =>
      [...item.getElementsByTagName('t')].map((part) => part.textContent ?? '').join(''))
    : []
  const stylesDocument = readXml('xl/styles.xml')
  const customFormats = new Map<number, string>()
  if (stylesDocument) {
    for (const format of [...stylesDocument.getElementsByTagName('numFmt')]) {
      customFormats.set(Number(format.getAttribute('numFmtId')), format.getAttribute('formatCode') ?? '')
    }
  }
  const styleFormats = stylesDocument
    ? [...(stylesDocument.getElementsByTagName('cellXfs')[0]?.getElementsByTagName('xf') ?? [])]
      .map((style) => Number(style.getAttribute('numFmtId')))
    : []
  const isDateStyle = (styleIndex: number) => {
    const formatId = styleFormats[styleIndex]
    if (formatId === undefined) return false
    if ((formatId >= 14 && formatId <= 22) || (formatId >= 45 && formatId <= 47)) return true
    const format = customFormats.get(formatId) ?? ''
    return /[ydhs]/i.test(format.replace(/"[^"]*"|\\.|_.|\*./g, ''))
  }
  const columnIndex = (reference: string) => {
    const letters = reference.match(/^[A-Z]+/i)?.[0].toUpperCase() ?? ''
    return [...letters].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1
  }
  const rows = new Map<number, unknown[]>()
  for (const row of sheet.getElementsByTagName('row')) {
    const rowNumber = Number(row.getAttribute('r'))
    const values: unknown[] = []
    for (const cell of [...row.getElementsByTagName('c')]) {
      const index = columnIndex(cell.getAttribute('r') ?? '')
      const cellType = cell.getAttribute('t')
      const rawValue = cell.getElementsByTagName('v')[0]?.textContent ?? ''
      let value: unknown = rawValue
      if (cellType === 's') value = sharedStrings[Number(rawValue)] ?? ''
      else if (cellType === 'inlineStr') {
        value = [...(cell.getElementsByTagName('is')[0]?.getElementsByTagName('t') ?? [])]
          .map((part) => part.textContent ?? '').join('')
      } else if (cellType === 'str') value = rawValue
      else if (cellType === 'b') value = rawValue === '1'
      else if (rawValue !== '') {
        const numeric = Number(rawValue)
        value = Number.isFinite(numeric) ? numeric : rawValue
        if (typeof value === 'number' && isDateStyle(Number(cell.getAttribute('s') ?? 0))) {
          value = new Date(Date.UTC(1899, 11, 30) + value * 86_400_000)
        }
      }
      values[index] = value
    }
    if (rowNumber > 0) rows.set(rowNumber, values)
  }
  return rows
}

export async function parseFlightWorkbook(file: File): Promise<ImportResult> {
  if (file.size > 25 * 1024 * 1024) throw new Error('El archivo Excel supera el máximo de 25 MB.')
  const rows = readWorkbookRows(new Uint8Array(await file.arrayBuffer()))
  const lastRow = [...rows.keys()].reduce((maximum, rowNumber) => Math.max(maximum, rowNumber), 0)
  if (!rows.has(1) || lastRow < 2) throw new Error('El archivo no contiene filas para importar.')

  const headers = (rows.get(1) ?? []).map(normalizedHeader)
  const indices = {
    flightTime: fieldIndex(headers, ['flighttime']),
    location: fieldIndex(headers, ['location']),
    aircraft: fieldIndex(headers, ['aircraftname']),
    task: fieldIndex(headers, ['tasktype']),
    area: fieldIndex(headers, ['sprayedarea']),
    amount: fieldIndex(headers, ['totalamountlkg', 'totalamount']),
    usage: fieldIndex(headers, ['usagepermulkgmu', 'usagepermulkgmumu', 'usagepermu']),
    duration: fieldIndex(headers, ['flightdurationminsec', 'flightduration']),
    pilot: fieldIndex(headers, ['pilotname', 'pliotname']),
    batterySerial: fieldIndex(headers, ['batterysn']),
    batteryStart: fieldIndex(headers, ['startingbatterylevel']),
    batteryEnd: fieldIndex(headers, ['endingbatterylevel']),
    speed: fieldIndex(headers, ['speed']),
    height: fieldIndex(headers, ['height']),
    rowSpacing: fieldIndex(headers, ['rowspacing']),
    bodyCode: fieldIndex(headers, ['bodycode']),
    plotId: fieldIndex(headers, ['plotid']),
  }
  if (indices.flightTime < 0 || indices.location < 0) {
    throw new Error('El Excel debe incluir las columnas Flight time y Location.')
  }

  const skippedRows: number[] = []
  const lowBatteryRows: number[] = []
  const grouped = new Map<string, FlightOperationDraft>()

  for (let rowNumber = 2; rowNumber <= lastRow; rowNumber += 1) {
    const row = rows.get(rowNumber) ?? []
    const valueAt = (index: number) => index < 0 ? null : row[index]
    const location = text(valueAt(indices.location))
    const elapsed = durationSeconds(valueAt(indices.duration))
    const interval = flightInterval(valueAt(indices.flightTime), elapsed)
    if (!location || !interval) {
      skippedRows.push(rowNumber)
      continue
    }

    const batteryStartLevel = optionalNumber(valueAt(indices.batteryStart))
    const batteryEndLevel = optionalNumber(valueAt(indices.batteryEnd))
    if (batteryEndLevel !== null && batteryEndLevel < 20) lowBatteryRows.push(rowNumber)
    const areaMu = optionalNumber(valueAt(indices.area))
    const amount = optionalNumber(valueAt(indices.amount))
    const segment: FlightSegmentDraft = {
      operationDate: interval.operationDate,
      startedAt: interval.startedAt,
      endedAt: interval.endedAt,
      flightTimeSeconds: interval.durationSeconds,
      taskType: optionalText(valueAt(indices.task)),
      areaMu,
      totalAmount: amount,
      amountUnit: amount === null ? null : 'L/Kg',
      usagePerMu: optionalNumber(valueAt(indices.usage)),
      aircraftName: optionalText(valueAt(indices.aircraft)),
      pilotName: optionalText(valueAt(indices.pilot)),
      batterySerialNumber: optionalText(valueAt(indices.batterySerial)),
      batteryStartLevel: batteryStartLevel !== null && batteryStartLevel <= 100 ? batteryStartLevel : null,
      batteryEndLevel: batteryEndLevel !== null && batteryEndLevel <= 100 ? batteryEndLevel : null,
      speedMs: optionalNumber(valueAt(indices.speed)),
      heightM: optionalNumber(valueAt(indices.height)),
      rowSpacing: optionalNumber(valueAt(indices.rowSpacing)),
      bodyCode: optionalText(valueAt(indices.bodyCode)),
      plotId: optionalText(valueAt(indices.plotId)),
    }
    const key = `${interval.operationDate}\u0000${location.toLocaleLowerCase()}`
    const operation: FlightOperationDraft = grouped.get(key) ?? {
      key,
      farmName: location,
      operationDate: interval.operationDate,
      startedAt: interval.startedAt,
      endedAt: interval.endedAt,
      taskType: null,
      areaMu: null,
      totalAmount: null,
      amountUnit: null,
      usagePerMu: null,
      farmAreaHa: null,
      flightTimeSeconds: 0,
      segments: [],
    }
    operation.startedAt = interval.startedAt < operation.startedAt ? interval.startedAt : operation.startedAt
    operation.endedAt = interval.endedAt > operation.endedAt ? interval.endedAt : operation.endedAt
    operation.flightTimeSeconds += interval.durationSeconds
    operation.segments.push(segment)
    grouped.set(key, operation)
  }

  for (const operation of grouped.values()) {
    const tasks = [...new Set(operation.segments.map((segment) => segment.taskType).filter((task): task is string => Boolean(task)))]
    operation.taskType = tasks.length ? tasks.join(', ') : null
    operation.areaMu = operation.segments.reduce<number | null>((total, segment) => {
      if (segment.areaMu === null) return total
      return (total ?? 0) + segment.areaMu
    }, null)
    operation.totalAmount = operation.segments.reduce<number | null>((total, segment) => {
      if (segment.totalAmount === null) return total
      return (total ?? 0) + segment.totalAmount
    }, null)
    operation.amountUnit = operation.totalAmount === null ? null : 'L/Kg'
    const usageSegments = operation.segments.filter((segment) => segment.usagePerMu !== null)
    const weightedUsageArea = usageSegments.reduce((total, segment) => total + (segment.areaMu ?? 0), 0)
    operation.usagePerMu = operation.areaMu && operation.totalAmount !== null
      ? operation.totalAmount / operation.areaMu
      : usageSegments.length && weightedUsageArea > 0
        ? usageSegments.reduce((total, segment) => total + (segment.usagePerMu ?? 0) * (segment.areaMu ?? 0), 0) / weightedUsageArea
        : usageSegments.length
          ? usageSegments.reduce((total, segment) => total + (segment.usagePerMu ?? 0), 0) / usageSegments.length
          : null
    operation.farmAreaHa = operation.areaMu === null ? null : operation.areaMu / 15
  }

  if (!grouped.size) {
    throw new Error('No hay filas importables: verifica Location y Flight time.')
  }
  return { operations: [...grouped.values()], skippedRows, lowBatteryRows }
}

export function normalizeAircraftName(value: string) {
  return value.toLocaleLowerCase().replace(/[^a-z0-9]/g, '')
}

export function mapKnownAircraft(value: string, drones: { id: string; internal_code: string; name: string }[]) {
  const normalized = normalizeAircraftName(value)
  const targetCode = normalized.includes('foxtrot')
    ? 'skytwo'
    : normalized.includes('asat70')
      ? 'skyone'
      : normalized
  return drones.find((drone) => {
    const code = normalizeAircraftName(drone.internal_code)
    const name = normalizeAircraftName(drone.name)
    return code === targetCode || name === targetCode || code.includes(targetCode) || name.includes(targetCode)
  })?.id ?? null
}

export async function workbookSha256(file: File) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
