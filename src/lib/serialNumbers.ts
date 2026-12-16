import { supabase } from './supabase'

type SerialNumberExclusions = {
  assetId?: string
  inventoryItemId?: string
}

export async function checkSerialNumberAvailability(
  orgId: string,
  serialNumber: string,
  exclusions: SerialNumberExclusions = {},
) {
  if (!supabase) return { available: false, error: 'No hay conexión con la base de datos.' }

  const { data, error } = await supabase.rpc('is_serial_number_available', {
    p_org_id: orgId,
    p_serial_number: serialNumber.trim(),
    p_exclude_asset_id: exclusions.assetId ?? null,
    p_exclude_inventory_item_id: exclusions.inventoryItemId ?? null,
  })

  return {
    available: data === true,
    error: error?.message ?? null,
  }
}

export function getSerialNumberErrorMessage(message: string) {
  if (/serial number is already registered|asset_serial_registry_pkey|inventory_items_org_serial_unique|assets_unique_serial_per_org/i.test(message)) {
    return 'Ese número de serie ya está registrado en otro artículo o activo de esta organización.'
  }
  return message
}
