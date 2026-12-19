import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Archive,
  Activity,
  Boxes,
  Check,
  CheckCircle2,
  CircleDollarSign,
  Drone,
  FileText,
  Gauge,
  Package,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
  Wrench,
} from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { supabase } from '../../lib/supabase'
import { checkSerialNumberAvailability, getSerialNumberErrorMessage } from '../../lib/serialNumbers'
import { DocumentAttachments } from '../documents/DocumentAttachments'
import { SerialNumberInput } from '../../components/SerialNumberInput'
import './inventory.css'

type InventoryItem = {
  id: string
  internal_code: string
  name: string
  category: string
  manufacturer_reference: string | null
  unit: string
  quantity_on_hand: number
  minimum_quantity: number
  location_id: string | null
  supplier_id: string | null
  unit_value: number | null
  active: boolean
  notes: string | null
  is_serialized: boolean
  serial_number: string | null
  manufacturer: string | null
  model: string | null
  acquired_on: string | null
  condition_status: 'available' | 'installed' | 'used' | 'damaged' | 'repair' | 'disposed'
  installed_asset_id: string | null
}

type InventoryBalance = { item_id: string; location_id: string | null; quantity_on_hand: number }
type Location = { id: string; name: string; active: boolean }
type Supplier = { id: string; name: string }
type Asset = { id: string; internal_code: string; name: string }
type MaintenanceRecord = { id: string; asset_id: string; performed_at: string; status: string }
type InventoryMovement = {
  id: string
  item_id: string
  movement_type: string
  quantity_delta: number
  maintenance_record_id: string | null
  asset_id: string | null
  source_location_id: string | null
  target_location_id: string | null
  reason: string | null
  created_by: string
  created_at: string
}

type InventoryStatusFilter = 'all' | 'available' | 'used' | 'installed' | 'maintenance' | 'damaged' | 'retired'

type ItemDraft = {
  name: string
  category: string
  unit: string
  opening_quantity: string
  location_id: string
  track_individually: boolean
  condition_status: InventoryItem['condition_status']
  serial_number: string
  manufacturer: string
  model: string
  manufacturer_reference: string
  acquired_on: string
  supplier_id: string
  unit_value: string
  notes: string
}

type MovementDraft = {
  item_id: string
  movement_type: string
  quantity: string
  source_location_id: string
  target_location_id: string
  asset_id: string
  maintenance_record_id: string
  reason: string
}

const emptyItemDraft: ItemDraft = {
  name: '',
  category: '',
  unit: 'unidad',
  opening_quantity: '0',
  location_id: '',
  track_individually: false,
  condition_status: 'available',
  serial_number: '',
  manufacturer: '',
  model: '',
  manufacturer_reference: '',
  acquired_on: '',
  supplier_id: '',
  unit_value: '',
  notes: '',
}

const emptyMovementDraft: MovementDraft = {
  item_id: '',
  movement_type: 'purchase',
  quantity: '',
  source_location_id: '',
  target_location_id: '',
  asset_id: '',
  maintenance_record_id: '',
  reason: '',
}

const movementOptions = [
  { code: 'purchase', label: 'Entrada por compra', direction: 'in' },
  { code: 'return', label: 'Devolución', direction: 'in' },
  { code: 'repair_return', label: 'Retorno de reparación', direction: 'in' },
  { code: 'installation', label: 'Instalación en activo', direction: 'out' },
  { code: 'consumption', label: 'Salida por consumo', direction: 'out' },
  { code: 'repair_sent', label: 'Envío a reparación', direction: 'out' },
  { code: 'write_off', label: 'Baja', direction: 'out' },
  { code: 'disposal', label: 'Desecho definitivo', direction: 'out' },
  { code: 'transfer', label: 'Traslado entre ubicaciones', direction: 'transfer' },
]

const suggestedItemNames = [
  'Bomba de agua',
  'Válvula solenoide',
  'Hélice',
  'Tanque',
  'Manguera',
  'Tornillo',
  'Boquilla de pulverización',
  'Filtro de línea',
  'Caudalímetro',
  'Abrazadera',
]

const unitStatusLabels: Record<InventoryItem['condition_status'], string> = {
  available: 'Disponible',
  installed: 'En dron',
  used: 'Usada',
  damaged: 'Dañada',
  repair: 'En reparación',
  disposed: 'Desechada',
}

const inventoryStatusPresentation: Record<InventoryStatusFilter, { label: string; tone: string }> = {
  all: { label: 'Todos', tone: 'neutral' },
  available: { label: 'Disponible', tone: 'available' },
  used: { label: 'Usada · reutilizable', tone: 'used' },
  installed: { label: 'En dron', tone: 'installed' },
  maintenance: { label: 'En mantenimiento', tone: 'maintenance' },
  damaged: { label: 'Dañada', tone: 'damaged' },
  retired: { label: 'Fuera de servicio', tone: 'retired' },
}

const inventoryStatusFilters: InventoryStatusFilter[] = [
  'all',
  'available',
  'used',
  'installed',
  'maintenance',
  'damaged',
  'retired',
]

function getInventoryStatus(item: InventoryItem): InventoryStatusFilter {
  if (!item.active || item.condition_status === 'disposed') return 'retired'
  if (!item.is_serialized) {
    switch (item.condition_status) {
      case 'available': return 'available'
      case 'used': return 'used'
      case 'installed': return 'installed'
      case 'repair': return 'maintenance'
      case 'damaged': return 'damaged'
    }
  }
  switch (item.condition_status) {
    case 'available': return 'available'
    case 'used': return 'used'
    case 'installed': return 'installed'
    case 'repair': return 'maintenance'
    case 'damaged': return 'damaged'
  }
}

function getInventoryUnitCount(item: InventoryItem) {
  if (!item.active) return 0
  if (item.is_serialized && ['installed', 'repair'].includes(item.condition_status)) return 1
  return Number(item.quantity_on_hand)
}

function isStoredUnitCondition(
  status: InventoryItem['condition_status'],
): status is 'available' | 'used' | 'damaged' {
  return status === 'available' || status === 'used' || status === 'damaged'
}

function inventoryCodePrefix(name: string) {
  return name.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .slice(0, 32)
    .replace(/^-+|-+$/g, '') || 'ARTICULO'
}

function previewInventoryCode(name: string, codes: string[]) {
  const prefix = inventoryCodePrefix(name)
  const nextNumber = codes.reduce((maximum, code) => {
    const match = code.match(new RegExp(`^${prefix}-([0-9]+)$`))
    return match ? Math.max(maximum, Number(match[1])) : maximum
  }, 0) + 1
  return `${prefix}-${String(nextNumber).padStart(3, '0')}`
}

function formatQuantity(value: number, unit: string) {
  return `${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 }).format(value)} ${unit}`
}

function usesWholeQuantity(unit: string) {
  const normalizedUnit = unit.trim().toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  return ['unidad', 'unidades', 'pieza', 'piezas', 'articulo', 'articulos', 'item', 'items'].includes(normalizedUnit)
}

function formatCurrency(value: number | null) {
  if (value === null) return 'Sin valor'
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(value)
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

function movementLabel(code: string) {
  return movementOptions.find((option) => option.code === code)?.label ?? code
}

function getErrorMessage(error: { message: string }) {
  const serialNumberError = getSerialNumberErrorMessage(error.message)
  if (serialNumberError !== error.message) return serialNumberError
  if (error.message.includes('Inventory movement exceeds')) return 'La cantidad supera las existencias disponibles en esa ubicación.'
  if (error.message.includes('Transfer exceeds')) return 'No hay suficiente existencia en la ubicación de origen.'
  if (error.message.includes('Serialized inventory must move one whole item at a time')) return 'Las piezas con seguimiento individual deben moverse de a una unidad completa.'
  if (error.message.includes('must be moved or retired before archiving')) return 'Primero registra una salida para dejar la existencia en cero.'
  if (error.message.includes('not installed on an asset')) return 'La pieza ya no aparece instalada en un dron. Actualiza el inventario e inténtalo de nuevo.'
  if (error.message.includes('opening quantity of one')) return 'Las piezas con seguimiento individual deben registrarse con existencia inicial de una unidad.'
  if (error.message.includes('unit of measure cannot change')) return 'No se puede cambiar la unidad de medida mientras haya existencias.'
  if (error.message.includes('duplicate key')) return 'El código interno o número de serie ya está registrado.'
  return error.message
}

export function InventoryPage() {
  const reduceMotion = useReducedMotion()
  const [orgId, setOrgId] = useState('')
  const [items, setItems] = useState<InventoryItem[]>([])
  const [archivedItems, setArchivedItems] = useState<InventoryItem[]>([])
  const [allItemNames, setAllItemNames] = useState<Map<string, string>>(new Map())
  const [catalogNames, setCatalogNames] = useState<string[]>([])
  const [existingCodes, setExistingCodes] = useState<string[]>([])
  const [balances, setBalances] = useState<InventoryBalance[]>([])
  const [locations, setLocations] = useState<Location[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [assets, setAssets] = useState<Asset[]>([])
  const [maintenanceRecords, setMaintenanceRecords] = useState<MaintenanceRecord[]>([])
  const [movements, setMovements] = useState<InventoryMovement[]>([])
  const [canRead, setCanRead] = useState(false)
  const [canManage, setCanManage] = useState(false)
  const [loading, setLoading] = useState(true)
  const [exportingPdf, setExportingPdf] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<InventoryStatusFilter>('all')
  const [itemModalOpen, setItemModalOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null)
  const [movementModalOpen, setMovementModalOpen] = useState(false)
  const [returningItem, setReturningItem] = useState<InventoryItem | null>(null)
  const [conditionEditingItem, setConditionEditingItem] = useState<InventoryItem | null>(null)
  const [conditionDraft, setConditionDraft] = useState<'available' | 'used' | 'damaged'>('available')
  const [disposingItem, setDisposingItem] = useState<InventoryItem | null>(null)
  const [disposalReason, setDisposalReason] = useState('')
  const [purgeModalOpen, setPurgeModalOpen] = useState(false)
  const [purgeConfirmation, setPurgeConfirmation] = useState('')
  const [savingMinimumId, setSavingMinimumId] = useState('')
  const [attachmentsItem, setAttachmentsItem] = useState<InventoryItem | null>(null)
  const [itemDraft, setItemDraft] = useState<ItemDraft>(emptyItemDraft)
  const [movementDraft, setMovementDraft] = useState<MovementDraft>(emptyMovementDraft)
  const [returnDraft, setReturnDraft] = useState({ condition: 'available', location_id: '', reason: '' })

  const loadData = useCallback(async () => {
    if (!supabase) return
    setError('')
    const { data: userData, error: userError } = await supabase.auth.getUser()
    if (userError || !userData.user) {
      setError(userError?.message ?? 'No se encontró una sesión activa.')
      setLoading(false)
      return
    }

    const { data: membership, error: membershipError } = await supabase
      .from('memberships')
      .select('org_id')
      .eq('user_id', userData.user.id)
      .eq('active', true)
      .limit(1)
      .maybeSingle()
    if (membershipError || !membership) {
      setError(membershipError?.message ?? 'Tu cuenta no tiene una membresía activa.')
      setLoading(false)
      return
    }

    const currentOrgId = membership.org_id
    setOrgId(currentOrgId)
    const [readPermission, managePermission] = await Promise.all([
      supabase.rpc('has_org_permission', { target_org: currentOrgId, permission: 'inventory.read' }),
      supabase.rpc('has_org_permission', { target_org: currentOrgId, permission: 'inventory.manage' }),
    ])
    if (readPermission.error || managePermission.error) {
      setError(readPermission.error?.message ?? managePermission.error?.message ?? 'No fue posible consultar tus permisos.')
      setLoading(false)
      return
    }
    if (!readPermission.data && !managePermission.data) {
      setError('Tu rol no tiene permiso para consultar el inventario.')
      setLoading(false)
      return
    }

    const [
      itemsResult,
      balancesResult,
      locationsResult,
      suppliersResult,
      movementsResult,
      assetsResult,
      maintenanceResult,
      catalogResult,
      archivedItemsResult,
    ] = await Promise.all([
      supabase.from('inventory_items')
        .select('id, internal_code, name, category, manufacturer_reference, unit, quantity_on_hand, minimum_quantity, location_id, supplier_id, unit_value, active, notes, is_serialized, serial_number, manufacturer, model, acquired_on, condition_status, installed_asset_id')
        .eq('org_id', currentOrgId)
        .eq('active', true)
        .order('internal_code'),
      supabase.from('inventory_location_balances')
        .select('item_id, location_id, quantity_on_hand')
        .eq('org_id', currentOrgId),
      supabase.from('locations')
        .select('id, name, active')
        .eq('org_id', currentOrgId)
        .order('name'),
      supabase.from('suppliers')
        .select('id, name')
        .eq('org_id', currentOrgId)
        .eq('active', true)
        .order('name'),
      supabase.from('inventory_movements')
        .select('id, item_id, movement_type, quantity_delta, maintenance_record_id, asset_id, source_location_id, target_location_id, reason, created_by, created_at')
        .eq('org_id', currentOrgId)
        .order('created_at', { ascending: false })
        .limit(60),
      supabase.from('assets')
        .select('id, internal_code, name')
        .eq('org_id', currentOrgId)
        .eq('active', true)
        .order('internal_code'),
      supabase.from('maintenance_records')
        .select('id, asset_id, performed_at, status')
        .eq('org_id', currentOrgId)
        .order('performed_at', { ascending: false })
        .limit(100),
      supabase.from('inventory_items')
        .select('id, name, internal_code')
        .eq('org_id', currentOrgId),
      supabase.from('inventory_items')
        .select('id, internal_code, name, category, manufacturer_reference, unit, quantity_on_hand, minimum_quantity, location_id, supplier_id, unit_value, active, notes, is_serialized, serial_number, manufacturer, model, acquired_on, condition_status, installed_asset_id')
        .eq('org_id', currentOrgId)
        .eq('active', false)
        .order('internal_code'),
    ])
    const firstError = itemsResult.error
      ?? balancesResult.error
      ?? locationsResult.error
      ?? suppliersResult.error
      ?? movementsResult.error
      ?? assetsResult.error
      ?? maintenanceResult.error
      ?? catalogResult.error
      ?? archivedItemsResult.error
    if (firstError) {
      setError(firstError.message)
      setLoading(false)
      return
    }
    setItems(itemsResult.data ?? [])
    setArchivedItems(archivedItemsResult.data ?? [])
    const catalogRows = catalogResult.data ?? []
    setCatalogNames([...new Set(catalogRows.map((item) => item.name))].sort((a, b) => a.localeCompare(b, 'es')))
    setExistingCodes(catalogRows.map((item) => item.internal_code))
    setAllItemNames(new Map(catalogRows.map((item) => [item.id, `${item.name} · ${item.internal_code}`])))
    setBalances(balancesResult.data ?? [])
    setLocations(locationsResult.data ?? [])
    setSuppliers(suppliersResult.data ?? [])
    setMovements(movementsResult.data ?? [])
    setAssets(assetsResult.data ?? [])
    setMaintenanceRecords(maintenanceResult.data ?? [])
    setCanRead(readPermission.data === true || managePermission.data === true)
    setCanManage(managePermission.data === true)
    setLoading(false)
  }, [])

  useEffect(() => {
    const task = window.setTimeout(() => void loadData(), 0)
    return () => window.clearTimeout(task)
  }, [loadData])

  useEffect(() => {
    const client = supabase
    if (!client || !orgId) return
    const channel = client
      .channel(`inventory-${orgId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_items', filter: `org_id=eq.${orgId}` }, () => void loadData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_movements', filter: `org_id=eq.${orgId}` }, () => void loadData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_location_balances', filter: `org_id=eq.${orgId}` }, () => void loadData())
      .subscribe((status, subscriptionError) => {
        if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && subscriptionError) {
          setError(subscriptionError.message)
        }
      })
    return () => { void client.removeChannel(channel) }
  }, [loadData, orgId])

  const itemNames = allItemNames
  const locationNames = useMemo(() => new Map(locations.map((location) => [location.id, location.name])), [locations])
  const supplierNames = useMemo(() => new Map(suppliers.map((supplier) => [supplier.id, supplier.name])), [suppliers])
  const assetNames = useMemo(() => new Map(assets.map((asset) => [asset.id, `${asset.name} · ${asset.internal_code}`])), [assets])
  const itemNameSuggestions = [...new Set([...suggestedItemNames, ...catalogNames])].sort((a, b) => a.localeCompare(b, 'es'))
  const generatedCodePreview = previewInventoryCode(itemDraft.name, existingCodes)
  const allInventoryItems = useMemo(() => [...items, ...archivedItems], [archivedItems, items])
  const statusCounts = useMemo(() => Object.fromEntries(inventoryStatusFilters.map((status) => [
    status,
    status === 'all'
      ? allInventoryItems.length
      : allInventoryItems.filter((item) => getInventoryStatus(item) === status).length,
  ])) as Record<InventoryStatusFilter, number>, [allInventoryItems])
  const filteredItems = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase()
    return allInventoryItems.filter((item) => {
      if (statusFilter !== 'all' && getInventoryStatus(item) !== statusFilter) return false
      if (!normalized) return true
      return [
      item.internal_code,
      item.name,
      item.category,
      item.serial_number,
      item.manufacturer,
      item.model,
      item.manufacturer_reference,
      ].some((value) => value?.toLocaleLowerCase().includes(normalized))
    })
  }, [allInventoryItems, query, statusFilter])
  const selectedItem = items.find((item) => item.id === movementDraft.item_id)
  const selectedMovement = movementOptions.find((option) => option.code === movementDraft.movement_type)
  const movementRequiresWholeQuantity = Boolean(selectedItem
    && (selectedItem.is_serialized || usesWholeQuantity(selectedItem.unit)))
  const availableMovementOptions = selectedItem?.is_serialized
    ? selectedItem.condition_status === 'repair'
      ? movementOptions.filter((option) => option.code === 'repair_return')
      : ['available', 'used'].includes(selectedItem.condition_status)
        ? movementOptions.filter((option) => ['installation', 'repair_sent', 'transfer'].includes(option.code))
        : []
    : movementOptions.filter((option) => option.code !== 'disposal')
  const selectedItemBalances = balances.filter((balance) => balance.item_id === selectedItem?.id && balance.quantity_on_hand > 0)
  const availableSourceLocations = selectedItemBalances
  const destinationLocations = locations.filter((location) => location.active && location.id !== movementDraft.source_location_id)
  const linkedMaintenanceRecords = maintenanceRecords.filter((record) =>
    (!movementDraft.asset_id || record.asset_id === movementDraft.asset_id)
      && (record.status === 'open' || record.status === 'in_progress' || record.status === 'completed'))
  const totalPhysicalUnits = items.reduce((total, item) => total + getInventoryUnitCount(item), 0)
  const unitsByStatus = useMemo(() => ({
    available: items.filter((item) => getInventoryStatus(item) === 'available').reduce((total, item) => total + getInventoryUnitCount(item), 0),
    used: items.filter((item) => getInventoryStatus(item) === 'used').reduce((total, item) => total + getInventoryUnitCount(item), 0),
    installed: items.filter((item) => getInventoryStatus(item) === 'installed').reduce((total, item) => total + getInventoryUnitCount(item), 0),
    maintenance: items.filter((item) => getInventoryStatus(item) === 'maintenance').reduce((total, item) => total + getInventoryUnitCount(item), 0),
    damaged: items.filter((item) => getInventoryStatus(item) === 'damaged').reduce((total, item) => total + getInventoryUnitCount(item), 0),
  }), [items])
  const totalValue = items.reduce((sum, item) => sum + Number(item.quantity_on_hand) * Number(item.unit_value ?? 0), 0)
  const serializedCount = items.filter((item) => item.is_serialized).length
  const lowStockItems = items.filter((item) => {
    const quantity = Number(item.quantity_on_hand)
    if (item.is_serialized && !['available', 'used'].includes(item.condition_status)) return false
    return quantity === 0
      || (Number(item.minimum_quantity) > 0 && quantity <= Number(item.minimum_quantity))
  })

  function openMovementForm(itemId = '') {
    setMovementDraft({ ...emptyMovementDraft, item_id: itemId })
    setError('')
    setNotice('')
    setMovementModalOpen(true)
  }

  function openItemForm(item?: InventoryItem) {
    setError('')
    setNotice('')
    setEditingItem(item ?? null)
    setItemDraft(item ? {
      name: item.name,
      category: item.category,
      unit: item.unit,
      opening_quantity: String(item.quantity_on_hand),
      location_id: item.location_id ?? '',
      track_individually: item.is_serialized,
      condition_status: item.condition_status,
      serial_number: item.serial_number ?? '',
      manufacturer: item.manufacturer ?? '',
      model: item.model ?? '',
      manufacturer_reference: item.manufacturer_reference ?? '',
      acquired_on: item.acquired_on ?? '',
      supplier_id: item.supplier_id ?? '',
      unit_value: item.unit_value === null ? '' : String(item.unit_value),
      notes: item.notes ?? '',
    } : emptyItemDraft)
    setItemModalOpen(true)
  }

  async function saveItem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !orgId) return
    setSaving(true)
    setError('')
    setNotice('')
    const serialNumber = itemDraft.serial_number.trim()
    if (serialNumber) {
      const serialCheck = await checkSerialNumberAvailability(orgId, serialNumber, {
        inventoryItemId: editingItem?.id,
      })
      if (serialCheck.error || !serialCheck.available) {
        setError(serialCheck.error
          ? getSerialNumberErrorMessage(serialCheck.error)
          : 'Ese número de serie ya está registrado en otro artículo o activo de esta organización.')
        setSaving(false)
        return
      }
    }

    if (editingItem) {
      const { error: updateError } = await supabase.rpc('update_inventory_item', {
        p_org_id: orgId,
        p_item_id: editingItem.id,
        p_name: itemDraft.name.trim(),
        p_category: itemDraft.category.trim(),
        p_unit: itemDraft.unit.trim(),
        p_manufacturer_reference: itemDraft.manufacturer_reference.trim() || null,
        p_manufacturer: itemDraft.manufacturer.trim() || null,
        p_model: itemDraft.model.trim() || null,
        p_serial_number: itemDraft.serial_number.trim() || null,
        p_acquired_on: itemDraft.acquired_on || null,
        p_supplier_id: itemDraft.supplier_id || null,
        p_unit_value: itemDraft.unit_value === '' ? null : Number(itemDraft.unit_value),
        p_notes: itemDraft.notes.trim() || null,
        p_condition_status: itemDraft.track_individually ? editingItem.condition_status : itemDraft.condition_status,
      })
      if (updateError) {
        setError(getErrorMessage(updateError))
      } else {
        setItemModalOpen(false)
        setEditingItem(null)
        setNotice('Datos del artículo actualizados.')
        await loadData()
      }
      setSaving(false)
      return
    }

    const { data: createdItemId, error: createError } = await supabase.rpc('create_inventory_item', {
      p_org_id: orgId,
      p_internal_code: '',
      p_name: itemDraft.name.trim(),
      p_category: itemDraft.category.trim(),
      p_unit: itemDraft.unit.trim(),
      p_opening_quantity: Number(itemDraft.opening_quantity),
      p_location_id: itemDraft.location_id || null,
      p_is_serialized: itemDraft.track_individually,
      p_serial_number: itemDraft.serial_number.trim() || null,
      p_manufacturer: itemDraft.manufacturer.trim() || null,
      p_model: itemDraft.model.trim() || null,
      p_manufacturer_reference: itemDraft.manufacturer_reference.trim() || null,
      p_acquired_on: itemDraft.acquired_on || null,
      p_supplier_id: itemDraft.supplier_id || null,
      p_unit_value: itemDraft.unit_value === '' ? null : Number(itemDraft.unit_value),
      p_notes: itemDraft.notes.trim() || null,
      p_condition_status: itemDraft.track_individually ? 'available' : itemDraft.condition_status,
    })
    if (createError) {
      setError(getErrorMessage(createError))
    } else {
      setItemModalOpen(false)
      setItemDraft(emptyItemDraft)
      const { data: createdItem, error: codeError } = await supabase
        .from('inventory_items')
        .select('internal_code')
        .eq('org_id', orgId)
        .eq('id', createdItemId ?? '')
        .maybeSingle()
      await loadData()
      if (codeError) {
        setError(`El artículo se registró, pero no se pudo consultar su código generado: ${codeError.message}`)
      } else if (!createdItem) {
        setError('El artículo se registró, pero no se pudo recuperar el código generado. Actualiza el inventario para consultarlo.')
      } else {
        setNotice(`Artículo registrado con código ${createdItem.internal_code}. La existencia inicial quedó guardada como movimiento.`)
      }
    }
    setSaving(false)
  }

  async function archiveItem(item: InventoryItem) {
    if (!supabase || !orgId || !window.confirm(`¿Archivar ${item.name} (${item.internal_code})? Se conservarán sus movimientos e historial.`)) return
    setSaving(true)
    setError('')
    setNotice('')
    const { error: archiveError } = await supabase.rpc('archive_inventory_item', {
      p_org_id: orgId,
      p_item_id: item.id,
    })
    if (archiveError) {
      setError(getErrorMessage(archiveError))
    } else {
      setNotice(`${item.name} fue archivado; su historial se conserva.`)
      await loadData()
    }
    setSaving(false)
  }

  async function returnUnit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !orgId || !returningItem) return
    setSaving(true)
    setError('')
    setNotice('')
    const { error: returnError } = await supabase.rpc('return_inventory_unit', {
      p_org_id: orgId,
      p_item_id: returningItem.id,
      p_condition: returnDraft.condition,
      p_location_id: returnDraft.location_id,
      p_reason: returnDraft.reason.trim(),
    })
    if (returnError) {
      setError(getErrorMessage(returnError))
    } else {
      setReturningItem(null)
      setReturnDraft({ condition: 'available', location_id: '', reason: '' })
      setNotice(`${returningItem.name} fue retirado del dron y su estado quedó actualizado.`)
      await loadData()
    }
    setSaving(false)
  }

  async function saveUnitCondition(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !orgId || !conditionEditingItem) return
    setSaving(true)
    setError('')
    setNotice('')
    const { error: conditionError } = await supabase.rpc('update_inventory_unit_condition', {
      p_org_id: orgId,
      p_item_id: conditionEditingItem.id,
      p_condition: conditionDraft,
    })
    if (conditionError) {
      setError(conditionError.message)
    } else {
      setConditionEditingItem(null)
      setNotice(`Estado de ${conditionEditingItem.name} actualizado. La pieza permanece en la base.`)
      await loadData()
    }
    setSaving(false)
  }

  async function disposeUnit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !orgId || !disposingItem) return
    setSaving(true)
    setError('')
    setNotice('')
    const { error: disposalError } = await supabase.rpc('dispose_inventory_unit', {
      p_org_id: orgId,
      p_item_id: disposingItem.id,
      p_reason: disposalReason.trim(),
    })
    if (disposalError) {
      setError(disposalError.message)
    } else {
      setDisposingItem(null)
      setDisposalReason('')
      setNotice(`${disposingItem.name} fue desechada y retirada del inventario activo. Su historial se conserva.`)
      await loadData()
    }
    setSaving(false)
  }

  async function purgeInventory(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !orgId) return
    if (purgeConfirmation !== 'VACIAR INVENTARIO') {
      setError('Escribe VACIAR INVENTARIO para confirmar.')
      return
    }

    setSaving(true)
    setError('')
    setNotice('')
    const { data: storagePaths, error: purgeError } = await supabase.rpc('purge_inventory', {
      p_org_id: orgId,
    })
    if (purgeError) {
      setError(purgeError.message)
      setSaving(false)
      return
    }

    setPurgeModalOpen(false)
    setPurgeConfirmation('')
    const storageErrors: string[] = []
    for (let index = 0; index < (storagePaths?.length ?? 0); index += 100) {
      const { error: removeError } = await supabase.storage
        .from('sky-logic-private')
        .remove(storagePaths?.slice(index, index + 100) ?? [])
      if (removeError) storageErrors.push(removeError.message)
    }
    await loadData()
    setNotice('El inventario quedó vacío. Se conservaron los eventos de auditoría.')
    if (storageErrors.length > 0) {
      setError(`Se eliminaron los registros del inventario, pero algunos archivos adjuntos no se pudieron borrar: ${[...new Set(storageErrors)].join('; ')}`)
    }
    setSaving(false)
  }

  async function recordMovement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !orgId || !selectedMovement) return
    if (!availableMovementOptions.some((option) => option.code === movementDraft.movement_type)) {
      setError('El estado actual de esta pieza no permite ese movimiento. Cambia su estado o usa la acción correspondiente.')
      return
    }
    if (selectedItem?.is_serialized && !['available', 'used'].includes(selectedItem.condition_status)
      && !(selectedItem.condition_status === 'repair' && movementDraft.movement_type === 'repair_return')) {
      setError('Esta pieza no está disponible para ese movimiento. Las piezas en drones deben retirarse desde su ficha y las dañadas solo se pueden desechar.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    const { error: movementError } = await supabase.rpc('record_inventory_movement', {
      p_org_id: orgId,
      p_item_id: movementDraft.item_id,
      p_movement_type: movementDraft.movement_type,
      p_quantity: Number(movementDraft.quantity),
      p_reason: movementDraft.reason.trim() || null,
      p_source_location_id: movementDraft.source_location_id === '__unassigned__' ? null : movementDraft.source_location_id || null,
      p_target_location_id: movementDraft.target_location_id || null,
      p_asset_id: movementDraft.asset_id || null,
      p_maintenance_record_id: movementDraft.maintenance_record_id || null,
    })
    if (movementError) {
      setError(getErrorMessage(movementError))
    } else {
      setMovementModalOpen(false)
      setMovementDraft(emptyMovementDraft)
      setNotice('Movimiento registrado y existencias actualizadas de forma transaccional.')
      await loadData()
    }
    setSaving(false)
  }

  async function updateMinimumQuantity(item: InventoryItem, rawValue: string) {
    if (!supabase || !orgId) return false
    const minimumQuantity = Number(rawValue)
    if (!Number.isFinite(minimumQuantity) || minimumQuantity < 0) {
      setError('El nivel mínimo debe ser un número mayor o igual a cero.')
      return false
    }
    setSavingMinimumId(item.id)
    setError('')
    setNotice('')
    const { data, error: updateError } = await supabase.from('inventory_items')
      .update({ minimum_quantity: minimumQuantity })
      .eq('id', item.id)
      .eq('org_id', orgId)
      .select('id')
      .maybeSingle()
    if (updateError) {
      setError(updateError.message)
      setSavingMinimumId('')
      return false
    }
    if (!data) {
      setError('No fue posible guardar el nivel mínimo. Verifica tus permisos.')
      setSavingMinimumId('')
      return false
    }
    setItems((current) => current.map((candidate) => candidate.id === item.id
      ? { ...candidate, minimum_quantity: minimumQuantity }
      : candidate))
    setNotice(`Nivel mínimo de ${item.name} actualizado.`)
    setSavingMinimumId('')
    return true
  }

  async function exportInventoryPdf() {
    if (!supabase || !orgId) return
    setExportingPdf(true)
    setError('')
    setNotice('')
    const pdfModules = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ]).catch((error: unknown) => {
      setError(`No se pudieron cargar las herramientas para generar el PDF: ${error instanceof Error ? error.message : String(error)}`)
      setExportingPdf(false)
      return null
    })
    if (!pdfModules) return
    const [{ jsPDF }, { default: autoTable }] = pdfModules

    const [itemsResult, balancesResult, locationsResult, assetsResult] = await Promise.all([
      supabase.from('inventory_items')
        .select('id, internal_code, name, category, manufacturer_reference, unit, quantity_on_hand, minimum_quantity, location_id, supplier_id, unit_value, active, notes, is_serialized, serial_number, manufacturer, model, acquired_on, condition_status, installed_asset_id')
        .eq('org_id', orgId)
        .order('internal_code'),
      supabase.from('inventory_location_balances')
        .select('item_id, location_id, quantity_on_hand')
        .eq('org_id', orgId),
      supabase.from('locations')
        .select('id, name')
        .eq('org_id', orgId),
      supabase.from('assets')
        .select('id, internal_code, name')
        .eq('org_id', orgId),
    ])
    const reportError = itemsResult.error
      ?? balancesResult.error
      ?? locationsResult.error
      ?? assetsResult.error
    if (reportError) {
      setError(`No se pudo generar el PDF con los datos actuales: ${reportError.message}`)
      setExportingPdf(false)
      return
    }

    const reportItems = itemsResult.data ?? []
    const reportBalances = balancesResult.data ?? []
    const pdfLocationNames = new Map((locationsResult.data ?? []).map((location) => [location.id, location.name]))
    const pdfAssetNames = new Map((assetsResult.data ?? []).map((asset) => [asset.id, `${asset.name} · ${asset.internal_code}`]))
    const groupStatuses: Exclude<InventoryStatusFilter, 'all'>[] = [
      'available',
      'used',
      'installed',
      'maintenance',
      'damaged',
      'retired',
    ]
    const groupedItems = new Map(groupStatuses.map((status) => [
      status,
      reportItems.filter((item) => getInventoryStatus(item) === status),
    ]))
    const groupLabels: Record<Exclude<InventoryStatusFilter, 'all'>, string> = {
      available: 'Disponible / en buen estado',
      used: 'Usada / reutilizable',
      installed: 'Instalada en dron',
      maintenance: 'En mantenimiento',
      damaged: 'Dañada',
      retired: 'Fuera de servicio',
    }
    const groupUnits = (status: Exclude<InventoryStatusFilter, 'all'>) => (
      groupedItems.get(status)?.reduce((total, item) => total + getInventoryUnitCount(item), 0) ?? 0
    )
    const activeReportItems = reportItems.filter((item) => item.active)
    const totalReportUnits = activeReportItems.reduce((total, item) => total + getInventoryUnitCount(item), 0)
    const estimatedValue = activeReportItems.reduce(
      (total, item) => total + Number(item.quantity_on_hand) * Number(item.unit_value ?? 0),
      0,
    )
    const generatedAt = new Intl.DateTimeFormat('es-CO', {
      dateStyle: 'long',
      timeStyle: 'short',
    }).format(new Date())
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
    doc.setProperties({
      title: 'Informe de inventario · Sky Logic',
      subject: 'Resumen actualizado del inventario y sus estados',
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
    doc.text('Informe de inventario', 15, 23)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.text('Gestión de operaciones', 282, 13, { align: 'right' })
    doc.text(`Generado el ${generatedAt}`, 282, 22, { align: 'right' })

    const summaryMetrics = [
      { label: 'Referencias activas', value: String(activeReportItems.length), color: [49, 139, 240] as [number, number, number] },
      { label: 'Unidades físicas', value: String(totalReportUnits), color: [49, 139, 240] as [number, number, number] },
      { label: 'Disponibles', value: String(groupUnits('available')), color: [35, 198, 161] as [number, number, number] },
      { label: 'Usadas · reutilizables', value: String(groupUnits('used')), color: [115, 160, 230] as [number, number, number] },
      { label: 'En dron', value: String(groupUnits('installed')), color: [170, 132, 255] as [number, number, number] },
      { label: 'En mantenimiento', value: String(groupUnits('maintenance')), color: [231, 167, 73] as [number, number, number] },
      { label: 'Dañadas', value: String(groupUnits('damaged')), color: [241, 104, 104] as [number, number, number] },
      { label: 'Fuera de servicio', value: String(groupedItems.get('retired')?.length ?? 0), color: [130, 140, 155] as [number, number, number] },
    ]
    summaryMetrics.forEach((metric, index) => {
      const column = index % 4
      const row = Math.floor(index / 4)
      const x = 15 + column * 67
      const y = 43 + row * 28
      doc.setFillColor(246, 249, 253)
      doc.setDrawColor(224, 231, 239)
      doc.roundedRect(x, y, 62, 23, 2, 2, 'FD')
      doc.setFillColor(...metric.color)
      doc.roundedRect(x, y, 2, 23, 1, 1, 'F')
      doc.setTextColor(83, 96, 114)
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(7)
      doc.text(metric.label, x + 6, y + 7)
      doc.setTextColor(22, 38, 59)
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(14)
      doc.text(metric.value, x + 6, y + 18)
    })

    doc.setTextColor(22, 38, 59)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    doc.text('Distribución por estado', 15, 107)
    autoTable(doc, {
      startY: 111,
      margin: { left: 15, right: 15 },
      head: [['Estado', 'Referencias', 'Unidades físicas']],
      body: groupStatuses.map((status) => [
        groupLabels[status],
        String(groupedItems.get(status)?.length ?? 0),
        status === 'retired' ? '—' : String(groupUnits(status)),
      ]),
      theme: 'grid',
      headStyles: { fillColor: [20, 45, 76], textColor: [255, 255, 255], fontSize: 8 },
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.5, textColor: [42, 54, 70] },
      alternateRowStyles: { fillColor: [246, 249, 253] },
      columnStyles: { 1: { halign: 'center' }, 2: { halign: 'center' } },
    })

    doc.addPage()
    doc.setFillColor(12, 27, 49)
    doc.rect(0, 0, 297, 24, 'F')
    doc.setTextColor(255, 255, 255)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(13)
    doc.text('Resumen por categoría', 15, 15)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(83, 96, 114)
    doc.text(`Valor estimado del stock activo: ${formatCurrency(estimatedValue)}. Las referencias fuera de servicio no cuentan como unidades activas.`, 15, 28)
    const categorySummary = new Map<string, {
      references: number
      units: number
      damaged: number
      maintenance: number
      retired: number
    }>()
    reportItems.forEach((item) => {
      const category = item.category || 'Sin categoría'
      const summary = categorySummary.get(category) ?? { references: 0, units: 0, damaged: 0, maintenance: 0, retired: 0 }
      summary.references += 1
      summary.units += getInventoryUnitCount(item)
      if (getInventoryStatus(item) === 'damaged') summary.damaged += getInventoryUnitCount(item)
      if (getInventoryStatus(item) === 'maintenance') summary.maintenance += getInventoryUnitCount(item)
      if (getInventoryStatus(item) === 'retired') summary.retired += 1
      categorySummary.set(category, summary)
    })
    autoTable(doc, {
      startY: 34,
      margin: { left: 15, right: 15 },
      head: [['Categoría', 'Referencias', 'Unidades activas', 'Dañadas', 'En mantenimiento', 'Fuera de servicio']],
      body: [...categorySummary.entries()]
        .sort(([left], [right]) => left.localeCompare(right, 'es'))
        .map(([category, summary]) => [
          category,
          String(summary.references),
          String(summary.units),
          String(summary.damaged),
          String(summary.maintenance),
          String(summary.retired),
        ]),
      theme: 'grid',
      headStyles: { fillColor: [20, 45, 76], textColor: [255, 255, 255], fontSize: 8 },
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.5, textColor: [42, 54, 70] },
      alternateRowStyles: { fillColor: [246, 249, 253] },
    })
    const statusColors: Record<Exclude<InventoryStatusFilter, 'all'>, [number, number, number]> = {
      available: [35, 150, 122],
      used: [82, 122, 184],
      installed: [116, 87, 190],
      maintenance: [181, 127, 37],
      damaged: [190, 69, 69],
      retired: [95, 105, 120],
    }
    const pdfRowsForItem = (item: (typeof reportItems)[number]) => {
      const itemLocationBalances = reportBalances.filter((balance) => balance.item_id === item.id && balance.quantity_on_hand > 0)
      const locationSummary = item.installed_asset_id
        ? pdfAssetNames.get(item.installed_asset_id) ?? 'Dron'
        : itemLocationBalances.map((balance) => (
          `${pdfLocationNames.get(balance.location_id ?? '') ?? 'Sin ubicación'} · ${formatQuantity(Number(balance.quantity_on_hand), item.unit)}`
        )).join(' / ') || pdfLocationNames.get(item.location_id ?? '') || 'Sin ubicación registrada'
      const reportStatus = getInventoryStatus(item)
      return [
        item.name,
        item.internal_code,
        item.category,
        formatQuantity(getInventoryUnitCount(item), item.unit),
        item.serial_number ?? '—',
        locationSummary,
        inventoryStatusPresentation[reportStatus].label,
      ]
    }

    groupStatuses.forEach((status) => {
      doc.addPage()
      autoTable(doc, {
        startY: 35,
        margin: { top: 35, left: 12, right: 12, bottom: 14 },
        head: [['Elemento', 'Código', 'Categoría', 'Cantidad', 'N.º de serie', 'Ubicación / activo', 'Estado']],
        body: (groupedItems.get(status) ?? [])
          .slice()
          .sort((left, right) => left.name.localeCompare(right.name, 'es'))
          .map(pdfRowsForItem),
        theme: 'grid',
        headStyles: { fillColor: statusColors[status], textColor: [255, 255, 255], fontSize: 7 },
        styles: { font: 'helvetica', fontSize: 7, cellPadding: 2, overflow: 'linebreak', textColor: [42, 54, 70] },
        alternateRowStyles: { fillColor: [246, 249, 253] },
        columnStyles: {
          0: { cellWidth: 42 },
          1: { cellWidth: 35 },
          2: { cellWidth: 31 },
          3: { cellWidth: 21, halign: 'right' },
          4: { cellWidth: 31 },
          5: { cellWidth: 58 },
          6: { cellWidth: 43 },
        },
        didDrawPage: () => {
          doc.setFillColor(12, 27, 49)
          doc.rect(0, 0, 297, 25, 'F')
          doc.setTextColor(104, 176, 255)
          doc.setFont('helvetica', 'bold')
          doc.setFontSize(8)
          doc.text('SKY LOGIC · INVENTARIO', 12, 9)
          doc.setTextColor(255, 255, 255)
          doc.setFontSize(12)
          doc.text(groupLabels[status], 12, 19)
        },
      })
    })

    const pageCount = doc.getNumberOfPages()
    for (let page = 1; page <= pageCount; page += 1) {
      doc.setPage(page)
      doc.setDrawColor(220, 227, 236)
      doc.line(12, 201, 285, 201)
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(7)
      doc.setTextColor(110, 122, 138)
      doc.text(`Sky Logic · Informe de inventario · ${generatedAt}`, 12, 206)
      doc.text(`Página ${page} de ${pageCount}`, 285, 206, { align: 'right' })
    }

    const fileDate = new Date().toISOString().slice(0, 10)
    doc.save(`sky-logic-inventario-${fileDate}.pdf`)
    setNotice('Informe PDF generado con datos actualizados de Supabase.')
    setExportingPdf(false)
  }

  return (
    <motion.section className="inventory-page" initial={reduceMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <div className="inventory-toolbar">
        <div>
          <strong>Control de repuestos</strong>
          <span>Existencias por ubicación y trazabilidad de movimientos</span>
        </div>
        <div className="inventory-actions">
          <label className="inventory-search">
            <Search size={16} />
            <input aria-label="Buscar artículos" placeholder="Buscar código, nombre o serie" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <button className="icon-button" type="button" aria-label="Actualizar inventario" onClick={() => { setLoading(true); void loadData() }} disabled={loading}><RefreshCw size={17} /></button>
          {canRead && <button className="secondary-button" type="button" onClick={() => void exportInventoryPdf()} disabled={loading || exportingPdf}><FileText size={16} /> {exportingPdf ? 'Generando PDF…' : 'Descargar informe'}</button>}
          {canManage && <>
            <button className="secondary-button" type="button" onClick={() => openMovementForm()}><ArrowLeftRight size={16} /> Registrar movimiento</button>
            <button className="primary-button" type="button" onClick={() => openItemForm()}><Plus size={16} /> Nuevo artículo</button>
            <button className="inventory-purge-button" type="button" onClick={() => { setError(''); setNotice(''); setPurgeConfirmation(''); setPurgeModalOpen(true) }}><Trash2 size={16} /> Vaciar inventario</button>
          </>}
        </div>
      </div>

      {error && <div className="inline-error" role="alert"><AlertTriangle size={17} />{error}</div>}
      {notice && <div className="inline-success" role="status"><Check size={16} />{notice}</div>}

      <div className="inventory-stats">
        <article className="inventory-stat-card"><span className="inventory-stat-icon inventory-stat-blue"><Boxes size={18} /></span><div><strong>{items.length}</strong><small>Referencias activas</small></div></article>
        <article className="inventory-stat-card"><span className="inventory-stat-icon inventory-stat-blue"><Package size={18} /></span><div><strong>{totalPhysicalUnits}</strong><small>Unidades en gestión</small></div></article>
        <article className="inventory-stat-card"><span className="inventory-stat-icon inventory-stat-green"><CheckCircle2 size={18} /></span><div><strong>{unitsByStatus.available}</strong><small>Disponibles</small></div></article>
        <article className="inventory-stat-card"><span className="inventory-stat-icon inventory-stat-used"><Activity size={18} /></span><div><strong>{unitsByStatus.used}</strong><small>Usadas · reutilizables</small></div></article>
        <article className="inventory-stat-card"><span className="inventory-stat-icon inventory-stat-purple"><Drone size={18} /></span><div><strong>{unitsByStatus.installed}</strong><small>En dron</small></div></article>
        <article className="inventory-stat-card"><span className="inventory-stat-icon inventory-stat-amber"><Wrench size={18} /></span><div><strong>{unitsByStatus.maintenance}</strong><small>En mantenimiento</small></div></article>
        <article className="inventory-stat-card"><span className="inventory-stat-icon inventory-stat-red"><AlertTriangle size={18} /></span><div><strong>{unitsByStatus.damaged}</strong><small>Dañadas</small></div></article>
        <article className="inventory-stat-card"><span className="inventory-stat-icon inventory-stat-gray"><Archive size={18} /></span><div><strong>{archivedItems.length}</strong><small>Fuera de servicio</small></div></article>
        <article className="inventory-stat-card"><span className="inventory-stat-icon inventory-stat-amber"><CircleDollarSign size={18} /></span><div><strong>{formatCurrency(totalValue)}</strong><small>Valor estimado del stock</small></div></article>
        <article className="inventory-stat-card"><span className="inventory-stat-icon inventory-stat-purple"><Gauge size={18} /></span><div><strong>{lowStockItems.length}</strong><small>Alertas de inventario</small></div></article>
      </div>

      {lowStockItems.length > 0 && (
        <section className="inventory-section inventory-alert-section" aria-labelledby="inventory-alert-title">
          <div className="inventory-section-heading">
            <div><h2 id="inventory-alert-title">Alertas de inventario</h2><p>Artículos agotados o por debajo del umbral de reposición configurado.</p></div>
            <span>{lowStockItems.length} alertas</span>
          </div>
          <div className="inventory-alert-list">
            {lowStockItems.map((item) => (
              <article className={`inventory-alert-row${Number(item.quantity_on_hand) === 0 ? ' inventory-alert-empty' : ''}`} key={item.id}>
                <span className="inventory-alert-mark"><AlertTriangle size={16} /></span>
                <div><strong>{item.name}</strong><small>{item.internal_code} · {Number(item.quantity_on_hand) === 0 ? 'Agotado' : 'Existencia en nivel mínimo'}</small></div>
                <span className="inventory-alert-quantity">{formatQuantity(Number(item.quantity_on_hand), item.unit)} <small>de mínimo {formatQuantity(Number(item.minimum_quantity), item.unit)}</small></span>
                {canManage && <button className="inventory-item-move" type="button" onClick={() => openMovementForm(item.id)}><ArrowLeftRight size={15} /> Reponer</button>}
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="inventory-section">
        <div className="inventory-section-heading">
          <div><h2>Inventario por estado</h2><p>Filtra las referencias y unidades por su condición actual.</p></div>
          <span>{filteredItems.length} de {allInventoryItems.length} referencias · {serializedCount} con seguimiento individual</span>
        </div>
        <nav className="inventory-status-filters" aria-label="Filtrar artículos por estado">
          {inventoryStatusFilters.map((status) => (
            <button
              className={`inventory-filter-chip${statusFilter === status ? ' is-active' : ''}${status === 'all' ? '' : ` filter-${inventoryStatusPresentation[status].tone}`}`}
              type="button"
              key={status}
              aria-pressed={statusFilter === status}
              onClick={() => setStatusFilter(status)}
            >
              {inventoryStatusPresentation[status].label}<span>{statusCounts[status]}</span>
            </button>
          ))}
        </nav>
        {loading ? <div className="inventory-empty">Cargando inventario…</div> : filteredItems.length === 0 ? (
          <div className="inventory-empty"><Package size={26} /><strong>{query || statusFilter !== 'all' ? 'Sin resultados' : 'Aún no hay artículos'}</strong><span>{query ? 'Prueba con otro código, nombre o número de serie.' : statusFilter !== 'all' ? 'No hay referencias en este estado.' : 'Registra el primer repuesto para comenzar a controlar existencias.'}</span></div>
        ) : (
          <div className="inventory-item-list">
            {filteredItems.map((item) => {
              const status = getInventoryStatus(item)
              const presentation = inventoryStatusPresentation[status]
              const itemBalances = balances.filter((balance) => balance.item_id === item.id && balance.quantity_on_hand > 0)
              const storedLocation = locationNames.get(item.location_id ?? '')
              const locationSummary = !item.active
                ? 'Fuera de servicio'
                : item.installed_asset_id
                  ? assetNames.get(item.installed_asset_id) ?? 'Dron'
                  : itemBalances.length
                    ? itemBalances.map((balance) => `${locationNames.get(balance.location_id ?? '') ?? 'Sin ubicación'} · ${formatQuantity(Number(balance.quantity_on_hand), item.unit)}`).join(' / ')
                    : storedLocation ?? 'Sin ubicación con existencias'
              return (
                <article className={`inventory-item-card inventory-item-card-${presentation.tone}`} key={item.id}>
                  <div className="inventory-item-card-heading">
                    <span className="inventory-item-icon"><Package size={18} /></span>
                    <div className="inventory-item-title">
                      <strong>{item.name}</strong>
                      <span>{item.category} · {item.is_serialized ? 'Seguimiento individual' : 'Control por cantidad'}</span>
                    </div>
                    <span className={`inventory-status inventory-status-${presentation.tone}`}>{presentation.label}</span>
                  </div>
                  <div className="inventory-item-code"><span>Código interno</span><strong>{item.internal_code}</strong></div>
                  <div className="inventory-item-details">
                    <span><small>Cantidad</small><strong>{formatQuantity(getInventoryUnitCount(item), item.unit)}</strong></span>
                    {item.serial_number && <span><small>N.º de serie</small><strong>{item.serial_number}</strong></span>}
                    <span><small>Ubicación / activo</small><strong>{locationSummary}</strong></span>
                    {item.installed_asset_id && <span><small>Asignado a</small><strong>{assetNames.get(item.installed_asset_id) ?? 'Dron'}</strong></span>}
                    <span><small>Nivel mínimo</small><strong>{Number(item.minimum_quantity) > 0 ? formatQuantity(Number(item.minimum_quantity), item.unit) : 'Sin configurar'}</strong></span>
                    <span><small>Fabricante / modelo</small><strong>{[item.manufacturer, item.model, item.manufacturer_reference].filter(Boolean).join(' · ') || '—'}</strong></span>
                    <span><small>Proveedor</small><strong>{supplierNames.get(item.supplier_id ?? '') ?? '—'}</strong></span>
                    <span><small>Valor unitario</small><strong>{formatCurrency(item.unit_value)}</strong></span>
                  </div>
                  <div className="inventory-item-actions">
                    <button className="inventory-item-move" type="button" onClick={() => setAttachmentsItem(item)}><Paperclip size={15} /><span>Adjuntos</span></button>
                    {canManage && item.active && <>
                      {item.is_serialized && item.condition_status === 'installed' && <button className="inventory-item-move" type="button" onClick={() => { setError(''); setReturnDraft({ condition: 'available', location_id: '', reason: '' }); setReturningItem(item) }}><ArrowDownLeft size={15} /><span>Retirar de dron</span></button>}
                      {item.is_serialized && isStoredUnitCondition(item.condition_status) && Number(item.quantity_on_hand) === 1 && <button className="inventory-item-move" type="button" onClick={() => {
                        const condition = item.condition_status
                        if (!isStoredUnitCondition(condition)) return
                        setError('')
                        setConditionDraft(condition)
                        setConditionEditingItem(item)
                      }}><Pencil size={15} /><span>Cambiar estado</span></button>}
                      {item.is_serialized && item.condition_status === 'damaged' && <button className="inventory-purge-button" type="button" onClick={() => { setError(''); setDisposalReason(''); setDisposingItem(item) }}><Trash2 size={15} /><span>Desechar</span></button>}
                      <MinimumQuantityEditor
                        key={`${item.id}-${item.minimum_quantity}`}
                        value={Number(item.minimum_quantity)}
                        saving={savingMinimumId === item.id}
                        onSave={(value) => updateMinimumQuantity(item, value)}
                      />
                      <button className="inventory-item-move" type="button" onClick={() => openMovementForm(item.id)} aria-label={`Registrar movimiento de ${item.name}`} disabled={item.is_serialized && !['available', 'used', 'repair'].includes(item.condition_status)}><ArrowLeftRight size={16} /><span>Movimiento</span></button>
                      <button className="inventory-item-move" type="button" onClick={() => openItemForm(item)} disabled={saving}><Pencil size={15} /><span>Editar</span></button>
                      <button className="inventory-item-move" type="button" onClick={() => void archiveItem(item)} disabled={saving || Number(item.quantity_on_hand) > 0 || item.condition_status === 'installed'} title={Number(item.quantity_on_hand) > 0 || item.condition_status === 'installed' ? 'Registra primero la salida o el retiro de la pieza.' : 'Archivar y conservar el historial'}><Archive size={15} /><span>Archivar</span></button>
                    </>}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <section className="inventory-section">
        <div className="inventory-section-heading">
          <div><h2>Movimientos recientes</h2><p>Registro histórico de entradas, consumos, instalaciones y traslados.</p></div>
          <span>Últimos {movements.length}</span>
        </div>
        {movements.length === 0 ? <div className="inventory-empty">Los movimientos aparecerán aquí al registrar entradas o salidas.</div> : (
          <div className="inventory-movement-list">
            {movements.slice(0, 30).map((movement) => {
              const transfer = movement.movement_type === 'transfer'
              return (
                <article className="inventory-movement-row" key={movement.id}>
                  <span className={`inventory-movement-icon ${Number(movement.quantity_delta) > 0 ? 'is-incoming' : transfer ? 'is-transfer' : 'is-outgoing'}`}>
                    {Number(movement.quantity_delta) > 0 ? <ArrowDownLeft size={16} /> : transfer ? <ArrowLeftRight size={16} /> : <ArrowUpRight size={16} />}
                  </span>
                  <div className="inventory-movement-main">
                    <strong>{movementLabel(movement.movement_type)} · {itemNames.get(movement.item_id) ?? 'Artículo'}</strong>
                    <span>{movement.reason || (movement.asset_id ? `Activo: ${assetNames.get(movement.asset_id) ?? 'Activo'}` : 'Sin observaciones')}</span>
                  </div>
                  <span className={`inventory-movement-quantity ${Number(movement.quantity_delta) > 0 ? 'quantity-positive' : transfer ? 'quantity-neutral' : 'quantity-negative'}`}>
                    {transfer ? `${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 }).format(Math.abs(Number(movement.quantity_delta)))} trasladadas` : `${Number(movement.quantity_delta) > 0 ? '+' : ''}${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 }).format(Number(movement.quantity_delta))}`}
                  </span>
                  <div className="inventory-movement-meta"><span>{formatDate(movement.created_at)}</span><small>{movement.source_location_id ? locationNames.get(movement.source_location_id) : ''}{transfer ? ` → ${locationNames.get(movement.target_location_id ?? '') ?? 'Destino'}` : movement.target_location_id ? locationNames.get(movement.target_location_id) : ''}</small></div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <AnimatePresence>
        {attachmentsItem && (
          <DocumentAttachments
            orgId={orgId}
            entityId={attachmentsItem.id}
            entityName={`${attachmentsItem.name} · ${attachmentsItem.internal_code}`}
            targetField="inventory_item_id"
            canUpload={canManage}
            onClose={() => setAttachmentsItem(null)}
          />
        )}
        {itemModalOpen && (
          <div className="inventory-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setItemModalOpen(false) }}>
            <motion.section className="inventory-modal" role="dialog" aria-modal="true" aria-labelledby="inventory-item-title" initial={reduceMotion ? false : { opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }}>
              <div className="inventory-modal-header"><div><span className="eyebrow">INVENTARIO</span><h2 id="inventory-item-title">{editingItem ? 'Editar artículo' : 'Registrar artículo'}</h2></div><button className="icon-button" type="button" aria-label="Cerrar" onClick={() => { setItemModalOpen(false); setEditingItem(null) }} disabled={saving}><X size={18} /></button></div>
              <form className="inventory-form" onSubmit={saveItem}>
                <div className="inventory-form-grid">
                  <label>Código interno<input readOnly value={editingItem?.internal_code ?? generatedCodePreview} /><small>{editingItem ? 'El código se conserva al editar.' : 'Se genera automáticamente a partir del nombre.'}</small></label>
                  <label>Nombre<input required maxLength={120} list="inventory-item-name-suggestions" value={itemDraft.name} onChange={(event) => setItemDraft({ ...itemDraft, name: event.target.value })} /></label>
                  <datalist id="inventory-item-name-suggestions">{itemNameSuggestions.map((name) => <option key={name} value={name} />)}</datalist>
                  <label>Categoría<input required maxLength={80} placeholder="Ej. hélice, filtro, herramienta" value={itemDraft.category} onChange={(event) => setItemDraft({ ...itemDraft, category: event.target.value })} /></label>
                  <label>Unidad de medida<input required maxLength={24} placeholder="unidad, litro, kg…" disabled={Boolean(editingItem && Number(editingItem.quantity_on_hand) > 0)} value={itemDraft.unit} onChange={(event) => setItemDraft({ ...itemDraft, unit: event.target.value })} /></label>
                  <label>Marca / fabricante<input maxLength={100} value={itemDraft.manufacturer} onChange={(event) => setItemDraft({ ...itemDraft, manufacturer: event.target.value })} /></label>
                  <label>Modelo<input maxLength={100} value={itemDraft.model} onChange={(event) => setItemDraft({ ...itemDraft, model: event.target.value })} /></label>
                  <label>Referencia del fabricante<input maxLength={100} value={itemDraft.manufacturer_reference} onChange={(event) => setItemDraft({ ...itemDraft, manufacturer_reference: event.target.value })} /></label>
                  <label>Número de serie <span className="optional-label">Opcional</span><SerialNumberInput maxLength={120} value={itemDraft.serial_number} onChange={(serial_number) => setItemDraft((current) => ({ ...current, serial_number }))} /></label>
                  <label>Fecha de compra<input type="date" value={itemDraft.acquired_on} onChange={(event) => setItemDraft({ ...itemDraft, acquired_on: event.target.value })} /></label>
                  <label>Proveedor<select value={itemDraft.supplier_id} onChange={(event) => setItemDraft({ ...itemDraft, supplier_id: event.target.value })}><option value="">Sin especificar</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
                  <label>Valor unitario (COP)<input type="number" min="0" step="0.01" value={itemDraft.unit_value} onChange={(event) => setItemDraft({ ...itemDraft, unit_value: event.target.value })} /></label>
                  {!editingItem && <>
                    <label>Existencia inicial<input required type="number" min={itemDraft.track_individually ? '1' : '0'} max={itemDraft.track_individually ? '1' : undefined} step={itemDraft.track_individually ? '1' : '0.001'} value={itemDraft.opening_quantity} onChange={(event) => setItemDraft({ ...itemDraft, opening_quantity: event.target.value })} /></label>
                    <label>Ubicación inicial<select required={Number(itemDraft.opening_quantity) > 0} value={itemDraft.location_id} onChange={(event) => setItemDraft({ ...itemDraft, location_id: event.target.value })}><option value="">Sin ubicación</option>{locations.filter((location) => location.active).map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
                    <label className="inventory-checkbox"><input type="checkbox" checked={itemDraft.track_individually} onChange={(event) => setItemDraft({ ...itemDraft, track_individually: event.target.checked, condition_status: event.target.checked ? 'available' : itemDraft.condition_status, opening_quantity: event.target.checked ? '1' : itemDraft.opening_quantity })} /><span>Seguimiento individual por pieza (p. ej., bomba o hélice). Desactívalo para controlar consumibles, como tornillos, por cantidad.</span></label>
                  </>}
                  {!itemDraft.track_individually && <label>Estado de toda la existencia<select value={itemDraft.condition_status} onChange={(event) => setItemDraft({ ...itemDraft, condition_status: event.target.value as InventoryItem['condition_status'] })}><option value="available">Disponible</option><option value="used">Usada, reutilizable</option><option value="damaged">Dañada</option><option value="repair">En reparación</option></select><small>Este estado aplica a toda la cantidad de esta referencia.</small></label>}
                  <label className="inventory-form-wide">Observaciones<textarea rows={3} value={itemDraft.notes} onChange={(event) => setItemDraft({ ...itemDraft, notes: event.target.value })} /></label>
                </div>
                {error && <p className="form-error" role="alert">{error}</p>}
                <div className="inventory-modal-footer"><button className="secondary-button" type="button" onClick={() => { setItemModalOpen(false); setEditingItem(null) }} disabled={saving}>Cancelar</button><button className="primary-button" type="submit" disabled={saving}>{saving ? 'Guardando…' : editingItem ? 'Guardar cambios' : 'Registrar artículo'}</button></div>
              </form>
            </motion.section>
          </div>
        )}
        {returningItem && (
          <div className="inventory-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setReturningItem(null) }}>
            <motion.section className="inventory-modal inventory-modal-compact" role="dialog" aria-modal="true" aria-labelledby="inventory-unit-return-title" initial={reduceMotion ? false : { opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }}>
              <div className="inventory-modal-header"><div><span className="eyebrow">SEGUIMIENTO DE PIEZA</span><h2 id="inventory-unit-return-title">Retirar del dron</h2><p>{returningItem.name} · {returningItem.internal_code}</p></div><button className="icon-button" type="button" aria-label="Cerrar" onClick={() => setReturningItem(null)} disabled={saving}><X size={18} /></button></div>
              <form className="inventory-form" onSubmit={returnUnit}>
                <div className="inventory-form-grid">
                  <label>Estado al retirar<select value={returnDraft.condition} onChange={(event) => setReturnDraft({ ...returnDraft, condition: event.target.value })}><option value="available">Disponible</option><option value="used">Usada, conservar en base para reutilizar</option><option value="damaged">Dañada, conservar en base y no instalar</option></select></label>
                  <label>Ubicación de almacenamiento<select required value={returnDraft.location_id} onChange={(event) => setReturnDraft({ ...returnDraft, location_id: event.target.value })}><option value="">Selecciona ubicación</option>{locations.filter((location) => location.active).map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
                  <label className="inventory-form-wide">Motivo / observaciones<textarea required rows={3} value={returnDraft.reason} onChange={(event) => setReturnDraft({ ...returnDraft, reason: event.target.value })} /></label>
                </div>
                {error && <p className="form-error" role="alert">{error}</p>}
                <div className="inventory-modal-footer"><button className="secondary-button" type="button" onClick={() => setReturningItem(null)} disabled={saving}>Cancelar</button><button className="primary-button" type="submit" disabled={saving}>{saving ? 'Guardando…' : 'Confirmar retiro'}</button></div>
              </form>
            </motion.section>
          </div>
        )}
        {conditionEditingItem && (
          <div className="inventory-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setConditionEditingItem(null) }}>
            <motion.section className="inventory-modal inventory-modal-compact" role="dialog" aria-modal="true" aria-labelledby="inventory-unit-condition-title" initial={reduceMotion ? false : { opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }}>
              <div className="inventory-modal-header"><div><span className="eyebrow">PIEZA EN BASE</span><h2 id="inventory-unit-condition-title">Cambiar estado</h2><p>{conditionEditingItem.name} · {conditionEditingItem.internal_code}</p></div><button className="icon-button" type="button" aria-label="Cerrar" onClick={() => setConditionEditingItem(null)} disabled={saving}><X size={18} /></button></div>
              <form className="inventory-form" onSubmit={saveUnitCondition}>
                <p className="inventory-purge-warning">Cambiar el estado no retira la pieza de la base ni modifica su existencia. Las piezas usadas se pueden reutilizar; las dañadas no se pueden instalar hasta que se cambie su estado.</p>
                <label>Estado<select value={conditionDraft} onChange={(event) => {
                  const value = event.target.value
                  if (value === 'available' || value === 'used' || value === 'damaged') setConditionDraft(value)
                }}><option value="available">Disponible</option><option value="used">Usada, conservar para reutilizar</option><option value="damaged">Dañada, no instalar</option></select></label>
                {error && <p className="form-error" role="alert">{error}</p>}
                <div className="inventory-modal-footer"><button className="secondary-button" type="button" onClick={() => setConditionEditingItem(null)} disabled={saving}>Cancelar</button><button className="primary-button" type="submit" disabled={saving}>{saving ? 'Guardando…' : 'Guardar estado'}</button></div>
              </form>
            </motion.section>
          </div>
        )}
        {disposingItem && (
          <div className="inventory-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setDisposingItem(null) }}>
            <motion.section className="inventory-modal inventory-modal-compact" role="dialog" aria-modal="true" aria-labelledby="inventory-unit-disposal-title" initial={reduceMotion ? false : { opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }}>
              <div className="inventory-modal-header"><div><span className="eyebrow">RETIRO DEFINITIVO</span><h2 id="inventory-unit-disposal-title">Desechar pieza dañada</h2><p>{disposingItem.name} · {disposingItem.internal_code}</p></div><button className="icon-button" type="button" aria-label="Cerrar" onClick={() => setDisposingItem(null)} disabled={saving}><X size={18} /></button></div>
              <form className="inventory-form" onSubmit={disposeUnit}>
                <p className="inventory-purge-warning">La pieza dejará de aparecer en el inventario activo. Su movimiento y su historial de auditoría se conservarán.</p>
                <label>Motivo del desecho<textarea required rows={3} value={disposalReason} onChange={(event) => setDisposalReason(event.target.value)} /></label>
                {error && <p className="form-error" role="alert">{error}</p>}
                <div className="inventory-modal-footer"><button className="secondary-button" type="button" onClick={() => setDisposingItem(null)} disabled={saving}>Cancelar</button><button className="inventory-purge-button" type="submit" disabled={saving}>{saving ? 'Desechando…' : 'Confirmar desecho'}</button></div>
              </form>
            </motion.section>
          </div>
        )}
        {purgeModalOpen && (
          <div className="inventory-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setPurgeModalOpen(false) }}>
            <motion.section className="inventory-modal inventory-modal-compact" role="dialog" aria-modal="true" aria-labelledby="inventory-purge-title" initial={reduceMotion ? false : { opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }}>
              <div className="inventory-modal-header"><div><span className="eyebrow">ACCIÓN IRREVERSIBLE</span><h2 id="inventory-purge-title">Vaciar inventario</h2></div><button className="icon-button" type="button" aria-label="Cerrar" onClick={() => setPurgeModalOpen(false)} disabled={saving}><X size={18} /></button></div>
              <form className="inventory-form" onSubmit={purgeInventory}>
                <p className="inventory-purge-warning">Se eliminarán permanentemente todos los artículos (incluidos los archivados), existencias, movimientos y adjuntos del inventario de esta organización. Esto quitará también la relación de repuestos de los historiales de mantenimiento. Los eventos de auditoría se conservarán.</p>
                <label>Escribe <strong>VACIAR INVENTARIO</strong> para confirmar<input required autoComplete="off" value={purgeConfirmation} onChange={(event) => setPurgeConfirmation(event.target.value)} /></label>
                {error && <p className="form-error" role="alert">{error}</p>}
                <div className="inventory-modal-footer"><button className="secondary-button" type="button" onClick={() => setPurgeModalOpen(false)} disabled={saving}>Cancelar</button><button className="inventory-purge-button" type="submit" disabled={saving || purgeConfirmation !== 'VACIAR INVENTARIO'}>{saving ? 'Vaciando…' : 'Eliminar inventario'}</button></div>
              </form>
            </motion.section>
          </div>
        )}
        {movementModalOpen && (
          <div className="inventory-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setMovementModalOpen(false) }}>
            <motion.section className="inventory-modal inventory-modal-compact" role="dialog" aria-modal="true" aria-labelledby="inventory-movement-title" initial={reduceMotion ? false : { opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }}>
              <div className="inventory-modal-header"><div><span className="eyebrow">TRAZABILIDAD</span><h2 id="inventory-movement-title">Registrar movimiento</h2></div><button className="icon-button" type="button" aria-label="Cerrar" onClick={() => setMovementModalOpen(false)} disabled={saving}><X size={18} /></button></div>
              <form className="inventory-form" onSubmit={recordMovement}>
                <div className="inventory-form-grid">
                  <label className="inventory-form-wide">Artículo<select required value={movementDraft.item_id} onChange={(event) => {
                    const item = items.find((candidate) => candidate.id === event.target.value)
                    setMovementDraft({
                      ...emptyMovementDraft,
                      item_id: event.target.value,
                      movement_type: item?.is_serialized
                        ? item.condition_status === 'repair' ? 'repair_return' : 'installation'
                        : 'purchase',
                    })
                  }}><option value="">Selecciona un artículo</option>{items.filter((item) => !item.is_serialized || ['available', 'used', 'repair'].includes(item.condition_status)).map((item) => <option key={item.id} value={item.id}>{item.internal_code} · {item.name} ({formatQuantity(Number(item.quantity_on_hand), item.unit)}){item.is_serialized ? ` · ${unitStatusLabels[item.condition_status]}` : ''}</option>)}</select></label>
                  <label>Tipo de movimiento<select value={movementDraft.movement_type} onChange={(event) => setMovementDraft({ ...movementDraft, movement_type: event.target.value, source_location_id: '', target_location_id: '' })}>{availableMovementOptions.map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}</select></label>
                  <label>Cantidad ({selectedItem?.unit ?? 'unidad'})<input required type="number" min={movementRequiresWholeQuantity ? '1' : '0.001'} max={selectedItem?.is_serialized ? '1' : undefined} step={movementRequiresWholeQuantity ? '1' : '0.001'} value={movementDraft.quantity} onChange={(event) => setMovementDraft({ ...movementDraft, quantity: event.target.value })} /></label>
                  {selectedMovement?.direction !== 'in' && <label>Ubicación de origen<select required value={movementDraft.source_location_id} onChange={(event) => setMovementDraft({ ...movementDraft, source_location_id: event.target.value, target_location_id: movementDraft.target_location_id === event.target.value ? '' : movementDraft.target_location_id })}><option value="">Selecciona origen</option>{availableSourceLocations.map((balance) => { const location = locations.find((entry) => entry.id === balance.location_id); return <option key={`${balance.item_id}-${balance.location_id ?? 'none'}`} value={balance.location_id ?? '__unassigned__'} disabled={!balance.location_id && selectedMovement?.direction === 'transfer'}>{location ? `${location.name}${location.active ? '' : ' (inactiva)'}` : 'Sin ubicación'} · {formatQuantity(Number(balance.quantity_on_hand), selectedItem?.unit ?? '')}</option> })}</select></label>}
                  {selectedMovement?.direction !== 'out' && <label>Ubicación de destino<select required={selectedMovement?.direction === 'transfer' || Number(movementDraft.quantity) > 0} value={movementDraft.target_location_id} onChange={(event) => setMovementDraft({ ...movementDraft, target_location_id: event.target.value })}><option value="">Selecciona destino</option>{destinationLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>}
                  {(movementDraft.movement_type === 'installation' || movementDraft.movement_type === 'consumption') && <>
                    <label>Activo relacionado<select required={movementDraft.movement_type === 'installation'} value={movementDraft.asset_id} onChange={(event) => setMovementDraft({ ...movementDraft, asset_id: event.target.value, maintenance_record_id: '' })}><option value="">No especificado</option>{assets.map((asset) => <option key={asset.id} value={asset.id}>{assetNames.get(asset.id)}</option>)}</select></label>
                    <label>Mantenimiento relacionado<select value={movementDraft.maintenance_record_id} onChange={(event) => setMovementDraft({ ...movementDraft, maintenance_record_id: event.target.value })}><option value="">No especificado</option>{linkedMaintenanceRecords.map((record) => <option key={record.id} value={record.id}>{assetNames.get(record.asset_id) ?? 'Activo'} · {formatDate(record.performed_at)}</option>)}</select></label>
                  </>}
                  <label className="inventory-form-wide">Motivo / observaciones<textarea rows={3} required={['installation', 'consumption', 'repair_sent', 'write_off'].includes(movementDraft.movement_type)} value={movementDraft.reason} onChange={(event) => setMovementDraft({ ...movementDraft, reason: event.target.value })} /></label>
                </div>
                {error && <p className="form-error" role="alert">{error}</p>}
                <div className="inventory-modal-footer"><button className="secondary-button" type="button" onClick={() => setMovementModalOpen(false)} disabled={saving}>Cancelar</button><button className="primary-button" type="submit" disabled={saving || !items.length}>{saving ? 'Guardando…' : 'Confirmar movimiento'}</button></div>
              </form>
            </motion.section>
          </div>
        )}
      </AnimatePresence>
    </motion.section>
  )
}

function MinimumQuantityEditor({
  value,
  saving,
  onSave,
}: {
  value: number
  saving: boolean
  onSave: (value: string) => Promise<boolean>
}) {
  const [draft, setDraft] = useState(String(value))

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await onSave(draft)
  }

  return (
    <form className="inventory-minimum-editor" onSubmit={submit}>
      <label>
        Mínimo
        <input
          aria-label="Nivel mínimo de existencias"
          type="number"
          min="0"
          step="0.001"
          required
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <button className="secondary-button" type="submit" disabled={saving || draft === String(value)}>
        {saving ? 'Guardando…' : 'Guardar'}
      </button>
    </form>
  )
}
