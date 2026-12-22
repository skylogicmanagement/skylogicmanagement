import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BatteryCharging,
  Boxes,
  ChevronDown,
  ClipboardList,
  ChartNoAxesColumn,
  Clock3,
  Command,
  ContactRound,
  CircleHelp,
  Drone,
  Gauge,
  LayoutDashboard,
  LogOut,
  Menu,
  MapPinned,
  Moon,
  PackageCheck,
  Pencil,
  Plane,
  Settings2,
  ShieldCheck,
  Sun,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { Session } from '@supabase/supabase-js'
import { AssetsPage } from './features/assets/AssetsPage'
import { OperationsPage } from './features/operations/OperationsPage'
import { MaintenancePage } from './features/maintenance/MaintenancePage'
import { InventoryPage } from './features/inventory/InventoryPage'
import { PilotsPage } from './features/pilots/PilotsPage'
import { AuditPage } from './features/audit/AuditPage'
import { ReportsPage } from './features/reports/ReportsPage'
import { HeaderTools } from './features/global/HeaderTools'
import { UsersPage } from './features/users/UsersPage'
import { FarmsPage } from './features/farms/FarmsPage'
import { supabase, supabaseConfigError } from './lib/supabase'
import droneImage from '../drone-T70.png'

const FlightChart = lazy(() => import('./components/FlightChart'))

type DashboardStats = {
  assets: number
  drones: number
  activeOperations: number
  maintenance: number
  batteriesAvailable: number
  auxiliaryAvailable: number
}

const navigation = [
  { label: 'Resumen', icon: LayoutDashboard, section: 'GENERAL' },
  { label: 'Activos', icon: Boxes, section: 'GESTIÓN' },
  { label: 'Operaciones', icon: Plane, section: 'GESTIÓN' },
  { label: 'Fincas', icon: MapPinned, section: 'GESTIÓN' },
  { label: 'Pilotos', icon: ContactRound, section: 'GESTIÓN' },
  { label: 'Mantenimiento', icon: Wrench, section: 'GESTIÓN' },
  { label: 'Inventario', icon: PackageCheck, section: 'GESTIÓN' },
  { label: 'Reportes', icon: ChartNoAxesColumn, section: 'ANÁLISIS' },
  { label: 'Auditoría', icon: ShieldCheck, section: 'CONTROL' },
]

type FlightChartPoint = { day: string; [droneName: string]: string | number }

type FlightActivity = {
  logged_at: string
  flight_hours: number
  drone_asset_id: string
}

type FlightPeriod = '7d' | '30d' | '90d' | 'all'

type DroneSeries = {
  id: string
  name: string
  color: string
}

type FleetDrone = {
  id: string
  name: string
  status: string
}

type RecentOperation = {
  id: string
  operation_number: number
  status: string
  created_at: string
}

type PasswordFlow = 'invite' | 'recovery'

const droneColors = ['#2784f5', '#20c8bd', '#aa84ff', '#f0a54b', '#e86d98']

function getPasswordFlowFromUrl(): PasswordFlow | null {
  const flow = new URLSearchParams(window.location.search).get('flow')
  return flow === 'invite' || flow === 'recovery' ? flow : null
}

function getAuthErrorFromUrl() {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const errorCode = params.get('error_code')
  if (errorCode === 'otp_expired') {
    return 'El enlace venció o ya fue usado. Usa “Crear o recuperar contraseña” para recibir uno nuevo.'
  }
  return params.get('error_description') ?? ''
}

function getPasswordRedirectUrl(flow: PasswordFlow) {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin)
  url.searchParams.set('flow', flow)
  return url.toString()
}

function clearPasswordFlowFromUrl() {
  const url = new URL(window.location.href)
  url.searchParams.delete('flow')
  url.hash = ''
  window.history.replaceState(window.history.state, '', url)
}

function getBogotaDateKey(date: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}-${values.month}-${values.day}`
}

function shiftDateKey(dateKey: string, days: number) {
  const date = new Date(`${dateKey}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function shiftMonthKey(monthKey: string, months: number) {
  const date = new Date(`${monthKey}-01T12:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() + months)
  return date.toISOString().slice(0, 7)
}

function flightPeriodLabel(period: FlightPeriod) {
  if (period === 'all') return 'Todo el historial'
  return `Últimos ${period.slice(0, -1)} días`
}

const initialStats: DashboardStats = {
  assets: 0,
  drones: 0,
  activeOperations: 0,
  maintenance: 0,
  batteriesAvailable: 0,
  auxiliaryAvailable: 0,
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(Boolean(supabase))
  const [showInitialPageAnimation] = useState(() => window.sessionStorage.getItem('sky-logic-initial-page-animation') !== 'shown')
  const [authError, setAuthError] = useState(getAuthErrorFromUrl)
  const [authNotice, setAuthNotice] = useState('')
  const [passwordFlow, setPasswordFlow] = useState<PasswordFlow | null>(getPasswordFlowFromUrl)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [signingIn, setSigningIn] = useState(false)
  const [sendingRecovery, setSendingRecovery] = useState(false)
  const [authTransition, setAuthTransition] = useState<'login' | 'logout' | null>(null)
  const transitionTimeout = useRef<number | null>(null)

  useEffect(() => {
    window.sessionStorage.setItem('sky-logic-initial-page-animation', 'shown')
  }, [])

  function showAuthTransition(transition: 'login' | 'logout') {
    setAuthTransition(transition)
    if (transitionTimeout.current !== null) window.clearTimeout(transitionTimeout.current)
    transitionTimeout.current = window.setTimeout(() => setAuthTransition(null), 1500)
  }

  useEffect(() => {
    if (!supabase) return

    supabase.auth.getSession().then(({ data, error }) => {
      if (error) setAuthError(error.message)
      setSession(data.session)
      setAuthLoading(false)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession)
      if (event === 'PASSWORD_RECOVERY') setPasswordFlow('recovery')
      if (event === 'SIGNED_OUT') showAuthTransition('logout')
    })
    return () => {
      subscription.unsubscribe()
      if (transitionTimeout.current !== null) window.clearTimeout(transitionTimeout.current)
    }
  }, [])

  async function handleSignIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    setSigningIn(true)
    setAuthError('')
    setAuthNotice('')
    setPasswordFlow(null)
    clearPasswordFlowFromUrl()
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
      setAuthError(error.message)
    } else if (data.session) {
      setSession(data.session)
      showAuthTransition('login')
    }
    setSigningIn(false)
  }

  async function handlePasswordRecovery() {
    if (!supabase) return
    if (!email.trim()) {
      setAuthError('Escribe tu correo para enviarte el enlace de creación o recuperación de contraseña.')
      return
    }

    setSendingRecovery(true)
    setAuthError('')
    setAuthNotice('')
    clearPasswordFlowFromUrl()
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: getPasswordRedirectUrl('recovery'),
    })
    if (error) {
      setAuthError(error.message)
    } else {
      setAuthNotice('Si el correo corresponde a una cuenta autorizada, recibirás un enlace para crear o cambiar tu contraseña.')
    }
    setSendingRecovery(false)
  }

  function finishPasswordFlow() {
    clearPasswordFlowFromUrl()
    setPasswordFlow(null)
    setAuthError('')
  }

  if (!supabase) return <SetupScreen error={supabaseConfigError} />
  if (authLoading) return <LoadingScreen showDrone={showInitialPageAnimation} />
  const canSetPassword = passwordFlow === 'recovery' || Boolean(session?.user.invited_at)
  if (session && passwordFlow && !authError && canSetPassword) {
    return <PasswordSetupScreen flow={passwordFlow} onComplete={finishPasswordFlow} />
  }
  if (authTransition) return <AuthTransitionScreen transition={authTransition} />
  if (signingIn && session) return <LoadingScreen showDrone={false} />
  if (!session) {
    return (
      <SignInScreen
        email={email}
        password={password}
        error={authError}
        notice={authNotice}
        signingIn={signingIn}
        sendingRecovery={sendingRecovery}
        onEmailChange={setEmail}
        onPasswordChange={setPassword}
        onSubmit={handleSignIn}
        onPasswordRecovery={handlePasswordRecovery}
      />
    )
  }

  return <Workspace session={session} />
}

function SetupScreen({ error }: { error: string }) {
  return (
    <main className="setup-shell">
      <section className="setup-card">
        <img className="setup-logo" src={`${import.meta.env.BASE_URL}brand/logo.jpg`} alt="Logo de Sky Logic" />
        <span className="eyebrow">PLATAFORMA DE GESTIÓN</span>
        <h1>Conectemos Sky Logic</h1>
        <p>{error} Configúralas en tu entorno local o en los secrets de GitHub.</p>
        <div className="setup-code">
          <code>VITE_SUPABASE_URL</code>
          <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>
        </div>
        <p className="setup-note">
          No ingreses la clave <strong>service_role</strong> aquí ni la publiques
          en GitHub Pages.
        </p>
      </section>
    </main>
  )
}

function LoadingScreen({ showDrone }: { showDrone: boolean }) {
  return (
    <main className="loading-screen" aria-label="Cargando sesión">
      {showDrone && <img className="loading-drone" src={droneImage} alt="" />}
      <span className="loading-mark"><Command size={22} /></span>
      <span>Preparando tu espacio de trabajo</span>
    </main>
  )
}

function AuthTransitionScreen({ transition }: { transition: 'login' | 'logout' }) {
  const reduceMotion = useReducedMotion()
  const entering = transition === 'login'
  return (
    <motion.main className="auth-transition-screen" initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={reduceMotion ? undefined : { opacity: 0 }} aria-live="polite">
      <div className="auth-transition-radar" />
      <motion.img
        className="auth-transition-drone"
        src={droneImage}
        alt="Dron DJI Agras T70"
        initial={reduceMotion ? false : { opacity: 0, scale: 0.72, y: 25 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: reduceMotion ? 0 : 0.65, ease: 'easeOut' }}
      />
      <span className="auth-transition-eyebrow">SKY LOGIC · SISTEMA OPERATIVO</span>
      <h1>{entering ? 'Operación autorizada' : 'Sesión finalizada'}</h1>
      <p>{entering ? 'Sincronizando tu centro de control…' : 'Cerrando los sistemas de forma segura…'}</p>
      <span className="auth-transition-progress" />
    </motion.main>
  )
}

type SignInScreenProps = {
  email: string
  password: string
  error: string
  notice: string
  signingIn: boolean
  sendingRecovery: boolean
  onEmailChange: (value: string) => void
  onPasswordChange: (value: string) => void
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void
  onPasswordRecovery: () => void
}

function SignInScreen({
  email,
  password,
  error,
  notice,
  signingIn,
  sendingRecovery,
  onEmailChange,
  onPasswordChange,
  onSubmit,
  onPasswordRecovery,
}: SignInScreenProps) {
  return (
    <motion.main className="auth-shell" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.55 }}>
      <div className="auth-visual">
        <img src={`${import.meta.env.BASE_URL}brand/logo.jpg`} alt="Logo de Sky Logic" />
        <div className="auth-visual-orbit" />
        <div className="auth-visual-copy">
          <span className="eyebrow">CONTROL OPERATIVO EN UN SOLO LUGAR</span>
          <h1>Tu operación,<br />siempre en vuelo.</h1>
          <p>Activos, operaciones y mantenimiento con trazabilidad de principio a fin.</p>
        </div>
        <span className="auth-visual-footer">SKY LOGIC · GESTIÓN DE ACTIVOS</span>
      </div>
      <div className="auth-form-wrap">
        <div className="auth-form-box">
          <span className="eyebrow">BIENVENIDO DE NUEVO</span>
          <h2>Iniciar sesión</h2>
          <p className="muted">Ingresa con la cuenta autorizada por tu organización.</p>
          <form onSubmit={onSubmit}>
            <label htmlFor="email">Correo electrónico</label>
            <input id="email" type="email" autoComplete="username" required value={email} onChange={(event) => onEmailChange(event.target.value)} />
            <label htmlFor="password">Contraseña</label>
            <input id="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => onPasswordChange(event.target.value)} />
            {error && <p className="form-error" role="alert">{error}</p>}
            {notice && <p className="auth-notice" role="status">{notice}</p>}
            <button className="primary-button full-button" type="submit" disabled={signingIn}>
              {signingIn ? 'Validando acceso…' : 'Entrar a Sky Logic'}
              <ArrowUpRight size={17} />
            </button>
            <button className="auth-link-button" type="button" onClick={onPasswordRecovery} disabled={sendingRecovery}>
              {sendingRecovery ? 'Enviando enlace…' : 'Crear o recuperar contraseña'}
            </button>
          </form>
          <div className="auth-private"><ShieldCheck size={16} /> Acceso privado · Registro público deshabilitado</div>
        </div>
      </div>
    </motion.main>
  )
}

function PasswordSetupScreen({
  flow,
  onComplete,
}: {
  flow: PasswordFlow
  onComplete: () => void
}) {
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function submitPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    if (password.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres.')
      return
    }
    if (password !== confirmPassword) {
      setError('Las contraseñas no coinciden.')
      return
    }

    setSaving(true)
    setError('')
    const { error: updateError } = await supabase.auth.updateUser({ password })
    if (updateError) {
      setError(updateError.message)
      setSaving(false)
      return
    }
    onComplete()
  }

  return (
    <motion.main className="auth-shell" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.45 }}>
      <div className="auth-visual">
        <img src={`${import.meta.env.BASE_URL}brand/logo.jpg`} alt="Logo de Sky Logic" />
        <div className="auth-visual-orbit" />
        <div className="auth-visual-copy">
          <span className="eyebrow">ACCESO SEGURO</span>
          <h1>Tu cuenta,<br />bajo tu control.</h1>
          <p>Configura una contraseña personal para ingresar a Sky Logic de forma segura.</p>
        </div>
        <span className="auth-visual-footer">SKY LOGIC · GESTIÓN DE ACTIVOS</span>
      </div>
      <div className="auth-form-wrap">
        <div className="auth-form-box">
          <span className="eyebrow">{flow === 'invite' ? 'INVITACIÓN A SKY LOGIC' : 'RECUPERACIÓN DE ACCESO'}</span>
          <h2>{flow === 'invite' ? 'Crea tu contraseña' : 'Establece una contraseña'}</h2>
          <p className="muted">Usa al menos 8 caracteres. La necesitarás para iniciar sesión después.</p>
          <form onSubmit={submitPassword}>
            <label htmlFor="new-password">Nueva contraseña</label>
            <input id="new-password" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} />
            <label htmlFor="confirm-password">Confirma la contraseña</label>
            <input id="confirm-password" type="password" autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button full-button" type="submit" disabled={saving}>
              {saving ? 'Guardando contraseña…' : 'Guardar contraseña'}
              <ArrowUpRight size={17} />
            </button>
          </form>
          <div className="auth-private"><ShieldCheck size={16} /> La contraseña se guarda de forma segura en Supabase</div>
        </div>
      </div>
    </motion.main>
  )
}

function Workspace({ session }: { session: Session }) {
  const [page, setPage] = useState('Resumen')
  const [menuOpen, setMenuOpen] = useState(false)
  const [darkMode, setDarkMode] = useState(true)
  const [stats, setStats] = useState(initialStats)
  const [loadingStats, setLoadingStats] = useState(true)
  const [statsError, setStatsError] = useState('')
  const [flightData, setFlightData] = useState<FlightActivity[]>([])
  const [droneSeries, setDroneSeries] = useState<DroneSeries[]>([])
  const [flightHours, setFlightHours] = useState(0)
  const [fleet, setFleet] = useState<FleetDrone[]>([])
  const [recentOperations, setRecentOperations] = useState<RecentOperation[]>([])
  const [statusNames, setStatusNames] = useState<Record<string, string>>({})
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [profileEditorOpen, setProfileEditorOpen] = useState(false)
  const [profileName, setProfileName] = useState(typeof session.user.user_metadata.display_name === 'string' ? session.user.user_metadata.display_name : '')
  const [profilePhone, setProfilePhone] = useState('')
  const [profileOrgId, setProfileOrgId] = useState('')
  const [profileError, setProfileError] = useState('')
  const [profileNotice, setProfileNotice] = useState('')
  const [savingProfile, setSavingProfile] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [refreshToken, setRefreshToken] = useState(0)
  const [canManageUsers, setCanManageUsers] = useState(false)
  const [inviteRequestId, setInviteRequestId] = useState(0)
  const reduceMotion = useReducedMotion()
  const userEmail = session.user.email ?? 'Usuario'
  const profileDisplayName = profileName.trim() || userEmail.split('@')[0] || 'Usuario'
  const initials = useMemo(() => profileDisplayName.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase(), [profileDisplayName])

  useEffect(() => {
    let active = true
    async function loadProfile() {
      if (!supabase) return
      const { data: membership, error: membershipError } = await supabase
        .from('memberships')
        .select('org_id')
        .eq('user_id', session.user.id)
        .eq('active', true)
        .limit(1)
        .maybeSingle()
      if (!active) return
      if (membershipError) {
        setProfileError(membershipError.message)
        return
      }
      if (!membership) return
      setProfileOrgId(membership.org_id)
      const { data: canManage, error: permissionError } = await supabase.rpc('has_org_permission', {
        target_org: membership.org_id,
        permission: 'users.manage',
      })
      if (!active) return
      if (permissionError) {
        setStatsError(permissionError.message)
      } else {
        setCanManageUsers(canManage === true)
      }
      const { data, error } = await supabase
        .from('user_profiles')
        .select('display_name, phone')
        .eq('org_id', membership.org_id)
        .eq('user_id', session.user.id)
        .maybeSingle()
      if (!active) return
      if (error) {
        setProfileError(error.message)
        return
      }
      if (data) {
        setProfileName(data.display_name)
        setProfilePhone(data.phone ?? '')
      }
    }
    void loadProfile()
    return () => { active = false }
  }, [session.user.id])

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !profileOrgId) {
      setProfileError('No se encontró una membresía activa para guardar tu perfil.')
      return
    }
    const displayName = profileName.trim()
    if (!displayName) {
      setProfileError('Escribe el nombre que quieres mostrar.')
      return
    }
    setSavingProfile(true)
    setProfileError('')
    setProfileNotice('')
    const { error } = await supabase.from('user_profiles').upsert({
      org_id: profileOrgId,
      user_id: session.user.id,
      display_name: displayName,
      phone: profilePhone.trim() || null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'org_id,user_id' })
    if (error) {
      setProfileError(error.message)
    } else {
      setProfileName(displayName)
      setProfileNotice('Nombre del perfil actualizado.')
      setProfileEditorOpen(false)
    }
    setSavingProfile(false)
  }

  useEffect(() => {
    let active = true
    async function loadStats() {
      if (!supabase) return
      setLoadingStats(true)
      setStatsError('')
      const [assets, drones, operations, maintenance, batteries, auxiliaries, fleetAssets, recent, assetStatuses, operationStatuses] = await Promise.all([
        supabase.from('assets').select('id', { count: 'exact', head: true }).eq('active', true),
        supabase.from('assets').select('id', { count: 'exact', head: true }).eq('asset_type_code', 'drone').eq('active', true),
        supabase.from('operations').select('id', { count: 'exact', head: true }).in('status', ['preparing', 'in_transit', 'in_operation']),
        supabase.from('assets').select('id', { count: 'exact', head: true }).in('status', ['maintenance', 'repair']).eq('active', true),
        supabase.from('assets').select('id', { count: 'exact', head: true }).eq('asset_type_code', 'battery').eq('status', 'available').eq('active', true),
        supabase.from('assets').select('id', { count: 'exact', head: true }).in('asset_type_code', ['tank', 'pump', 'generator', 'tool', 'accessory', 'other']).eq('status', 'available').eq('active', true),
        supabase.from('assets').select('id, name, status').eq('asset_type_code', 'drone').eq('active', true).order('internal_code'),
        supabase.from('operations').select('id, operation_number, status, created_at').order('created_at', { ascending: false }).limit(4),
        supabase.from('asset_statuses').select('code, name').eq('active', true),
        supabase.from('operation_statuses').select('code, name').eq('active', true),
      ])
      const queryError = assets.error ?? drones.error ?? operations.error ?? maintenance.error ?? batteries.error ?? auxiliaries.error ?? fleetAssets.error ?? recent.error ?? assetStatuses.error ?? operationStatuses.error
      if (!active) return
      if (queryError) {
        setStatsError(queryError.message)
      } else {
        setFleet(fleetAssets.data ?? [])
        setRecentOperations(recent.data ?? [])
        setStatusNames(Object.fromEntries([
          ...(assetStatuses.data ?? []),
          ...(operationStatuses.data ?? []),
        ].map((status) => [status.code, status.name])))
        setStats({
          assets: assets.count ?? 0,
          drones: drones.count ?? 0,
          activeOperations: operations.count ?? 0,
          maintenance: maintenance.count ?? 0,
          batteriesAvailable: batteries.count ?? 0,
          auxiliaryAvailable: auxiliaries.count ?? 0,
        })
      }

      const flightLogs: Array<{ operation_id: string; logged_at: string; flight_hours: number; drone_asset_id: string }> = []
      let offset = 0
      let flightError = ''
      while (true) {
        const { data, error } = await supabase
          .from('flight_logs')
          .select('operation_id, logged_at, flight_hours, drone_asset_id')
          .order('logged_at')
          .range(offset, offset + 999)
        if (error) {
          flightError = error.message
          break
        }
        flightLogs.push(...(data ?? []))
        if (!data || data.length < 1000) break
        offset += 1000
      }

      const operationFlights: Array<{
        id: string
        drone_asset_id: string
        departure_at: string | null
        created_at: string
        flight_time_minutes: number
      }> = []
      offset = 0
      while (!flightError) {
        const { data, error } = await supabase
          .from('operations')
          .select('id, drone_asset_id, departure_at, created_at, flight_time_minutes')
          .not('drone_asset_id', 'is', null)
          .not('flight_time_minutes', 'is', null)
          .neq('status', 'cancelled')
          .order('created_at')
          .range(offset, offset + 999)
        if (error) {
          flightError = error.message
          break
        }
        operationFlights.push(...(data ?? []))
        if (!data || data.length < 1000) break
        offset += 1000
      }

      if (flightError) {
        if (active) {
          setFlightData([])
          setDroneSeries([])
          setFlightHours(0)
          setStatsError((current) => current ? `${current}; ${flightError}` : flightError)
        }
      } else {
        const loggedOperations = new Set(flightLogs.map((log) => `${log.operation_id}:${log.drone_asset_id}`))
        const activities: FlightActivity[] = [
          ...flightLogs.map((log) => ({
            logged_at: log.logged_at,
            flight_hours: Number(log.flight_hours),
            drone_asset_id: log.drone_asset_id,
          })),
          ...operationFlights.flatMap((operation) => loggedOperations.has(`${operation.id}:${operation.drone_asset_id}`)
            ? []
            : [{
                logged_at: operation.departure_at ?? operation.created_at,
                flight_hours: Number(operation.flight_time_minutes) / 60,
                drone_asset_id: operation.drone_asset_id,
              }]),
        ]
        const droneIds = [...new Set(activities.map((activity) => activity.drone_asset_id))]
        if (droneIds.length === 0) {
          if (active) {
            setFlightData([])
            setDroneSeries([])
            setFlightHours(0)
          }
        } else {
          const { data: dronesData, error: droneNamesError } = await supabase
            .from('assets')
            .select('id, name')
            .in('id', droneIds)
          if (droneNamesError) {
            if (active) setStatsError((current) => current ? `${current}; ${droneNamesError.message}` : droneNamesError.message)
          } else if (active) {
            const names = new Map((dronesData ?? []).map((drone) => [drone.id, drone.name]))
            const series = droneIds.map((id, index) => ({
              id,
              name: names.get(id) ?? 'Dron',
              color: droneColors[index % droneColors.length],
            }))
            setFlightData(activities)
            setDroneSeries(series)
            setFlightHours(activities.reduce((sum, activity) => sum + activity.flight_hours, 0))
          }
        }
      }
      setLoadingStats(false)
    }
    void loadStats()
    return () => { active = false }
  }, [refreshToken])

  useEffect(() => {
    const client = supabase
    if (!client) return

    const channel = client
      .channel(`dashboard-updates-${session.user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'assets' }, () => setRefreshToken((value) => value + 1))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'operations' }, () => setRefreshToken((value) => value + 1))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'operation_assets' }, () => setRefreshToken((value) => value + 1))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'flight_logs' }, () => setRefreshToken((value) => value + 1))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'maintenance_records' }, () => setRefreshToken((value) => value + 1))
      .subscribe((status, error) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setStatsError(error?.message ?? `Actualización en tiempo real no disponible (${status}).`)
        }
      })

    return () => {
      void client.removeChannel(channel)
    }
  }, [session.user.id])

  async function signOut() {
    if (!supabase) return
    const { error } = await supabase.auth.signOut()
    if (error) setStatsError(error.message)
  }

  const pageHeading = page === 'Resumen' ? 'Resumen general' : page
  const pageDescription = page === 'Resumen'
    ? 'Una vista clara de tus activos y la operación de Sky Logic.'
    : `Consulta y gestiona ${page.toLowerCase()} desde un espacio centralizado.`

  return (
    <div className={`workspace ${darkMode ? 'theme-dark' : 'theme-light'}`}>
      <AnimatePresence>
        {menuOpen && <motion.button className="mobile-backdrop" aria-label="Cerrar menú" onClick={() => setMenuOpen(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />}
      </AnimatePresence>
      <aside className={`sidebar ${menuOpen ? 'sidebar-open' : ''}`}>
        <div className="sidebar-brand">
          <img src={`${import.meta.env.BASE_URL}brand/logo.jpg`} alt="Logo de Sky Logic" />
          <button className="icon-button mobile-close" aria-label="Cerrar menú" onClick={() => setMenuOpen(false)}><X size={19} /></button>
        </div>
        <div className="workspace-switcher">
          <span className="workspace-mark">S</span>
          <span className="workspace-name"><strong>Sky Logic</strong><small>Espacio de trabajo</small></span>
          <ChevronDown size={15} />
        </div>
        <nav className="nav-groups" aria-label="Navegación principal">
          {['GENERAL', 'GESTIÓN', 'ANÁLISIS', 'CONTROL'].map((section) => (
            <div className="nav-group" key={section}>
              <span className="nav-label">{section}</span>
              {navigation.filter((item) => item.section === section).map(({ label, icon: Icon }) => (
                <button key={label} className={`nav-item ${page === label ? 'nav-item-active' : ''}`} onClick={() => { setPage(label); setMenuOpen(false) }}>
                  <Icon size={18} strokeWidth={1.8} /><span>{label}</span>
                  {label === 'Operaciones' && stats.activeOperations > 0 && <span className="nav-count">{stats.activeOperations}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className={`nav-item ${page === 'Configuración' ? 'nav-item-active' : ''}`} onClick={() => setPage('Configuración')}><Settings2 size={18} /><span>Configuración</span></button>
          <button className="sidebar-help" type="button" onClick={() => setHelpOpen(true)}>
            <span className="help-icon"><Activity size={17} /></span>
            <span className="sidebar-help-copy"><strong>Centro de ayuda</strong><span>Guía rápida de la plataforma</span></span>
            <ArrowUpRight size={15} />
          </button>
          <button className="profile-button" onClick={() => setUserMenuOpen((open) => !open)}>
            <span className="avatar">{initials}</span>
            <span className="profile-info"><strong>{profileDisplayName}</strong><small>{userEmail}</small></span>
            <ChevronDown size={15} />
          </button>
          {userMenuOpen && (
            <div className="profile-actions-menu">
              <button type="button" onClick={() => { setProfileError(''); setProfileNotice(''); setProfileEditorOpen(true); setUserMenuOpen(false) }}><Pencil size={15} /> Editar mi nombre</button>
              <button type="button" className="profile-action-signout" onClick={() => void signOut()}><LogOut size={15} /> Cerrar sesión</button>
            </div>
          )}
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label="Abrir menú" onClick={() => setMenuOpen(true)}><Menu size={20} /></button>
          <div className="breadcrumbs"><span>Sky Logic</span><span className="crumb-slash">/</span><strong>{page}</strong></div>
          <div className="topbar-actions">
            <HeaderTools userId={session.user.id} onNavigate={setPage} />
            <button className="icon-button" title={darkMode ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'} onClick={() => setDarkMode((mode) => !mode)}>{darkMode ? <Sun size={18} /> : <Moon size={18} />}</button>
          </div>
        </header>

        <main className="page-content">
          <div className="page-heading">
            <div>
              <div className="welcome-line"><span className="status-dot" /> PANEL DE CONTROL</div>
              <h1>{pageHeading}</h1>
              <p>{pageDescription}</p>
            </div>
          </div>

          {page === 'Resumen' ? (
            <Dashboard
              stats={stats}
              loading={loadingStats}
              error={statsError}
              flightData={flightData}
              droneSeries={droneSeries}
              flightHours={flightHours}
              fleet={fleet}
              recentOperations={recentOperations}
              statusNames={statusNames}
              reducedMotion={Boolean(reduceMotion)}
              canManageUsers={canManageUsers}
              onNavigate={setPage}
              onRegisterPerson={() => {
                setInviteRequestId((current) => current + 1)
                setPage('Configuración')
              }}
            />
          ) : page === 'Activos' ? (
            <AssetsPage userId={session.user.id} />
          ) : page === 'Operaciones' ? (
            <OperationsPage userId={session.user.id} />
          ) : page === 'Fincas' ? (
            <FarmsPage userId={session.user.id} />
          ) : page === 'Pilotos' ? (
            <PilotsPage userId={session.user.id} />
          ) : page === 'Mantenimiento' ? (
            <MaintenancePage />
          ) : page === 'Inventario' ? (
            <InventoryPage />
          ) : page === 'Reportes' ? (
            <ReportsPage />
          ) : page === 'Auditoría' ? (
            <AuditPage userId={session.user.id} />
          ) : page === 'Configuración' ? (
            <UsersPage userId={session.user.id} inviteRequestId={inviteRequestId} />
          ) : (
            <ModulePlaceholder page={page} onBack={() => setPage('Resumen')} />
          )}
          <footer className="page-footer"><span>© 2026 Sky Logic</span><span>Sistema de gestión de activos <i /> Información centralizada</span></footer>
        </main>
      </div>
      <HelpCenter open={helpOpen} onClose={() => setHelpOpen(false)} onNavigate={(targetPage) => { setPage(targetPage); setHelpOpen(false); setMenuOpen(false) }} />
      <ProfileEditor
        open={profileEditorOpen}
        name={profileName}
        phone={profilePhone}
        error={profileError}
        notice={profileNotice}
        saving={savingProfile}
        onNameChange={setProfileName}
        onPhoneChange={setProfilePhone}
        onSave={saveProfile}
        onClose={() => setProfileEditorOpen(false)}
      />
    </div>
  )
}

function ProfileEditor({
  open,
  name,
  phone,
  error,
  notice,
  saving,
  onNameChange,
  onPhoneChange,
  onSave,
  onClose,
}: {
  open: boolean
  name: string
  phone: string
  error: string
  notice: string
  saving: boolean
  onNameChange: (value: string) => void
  onPhoneChange: (value: string) => void
  onSave: (event: React.FormEvent<HTMLFormElement>) => void
  onClose: () => void
}) {
  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, open])

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="profile-editor-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !saving) onClose()
        }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.section className="profile-editor-dialog" role="dialog" aria-modal="true" aria-labelledby="profile-editor-title" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}>
            <header><div><h2 id="profile-editor-title">Mi perfil</h2><p>El nombre se mostrará en la aplicación y en la auditoría.</p></div><button className="icon-button" type="button" aria-label="Cerrar perfil" onClick={onClose}><X size={18} /></button></header>
            <form onSubmit={onSave}>
              <label>Nombre visible<input autoFocus required maxLength={120} value={name} onChange={(event) => onNameChange(event.target.value)} placeholder="Ej. María Gómez" /></label>
              <label>Teléfono <span>(opcional)</span><input type="tel" maxLength={40} value={phone} onChange={(event) => onPhoneChange(event.target.value)} placeholder="+57 ..." /></label>
              {error && <p className="inline-error" role="alert">{error}</p>}
              {notice && <p className="inline-success" role="status">{notice}</p>}
              <footer><button className="secondary-button" type="button" onClick={onClose} disabled={saving}>Cancelar</button><button className="primary-button" type="submit" disabled={saving}>{saving ? 'Guardando…' : 'Guardar perfil'}</button></footer>
            </form>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

const helpTopics = [
  { title: 'Resumen', description: 'Consulta indicadores, estado de la flota, horas y actividad reciente.', page: 'Resumen' },
  { title: 'Activos', description: 'Registra drones, baterías, controles y equipos. Edita seriales, ubicación, estado y responsables.', page: 'Activos' },
  { title: 'Operaciones', description: 'Registra salidas a fincas, activos asignados, pilotos y devoluciones.', page: 'Operaciones' },
  { title: 'Fincas', description: 'Consulta estadísticas de operaciones y horas de vuelo; administra los datos de cada finca.', page: 'Fincas' },
  { title: 'Pilotos', description: 'Administra los datos del personal que opera drones; no necesitan cuenta de acceso.', page: 'Pilotos' },
  { title: 'Mantenimiento', description: 'Consulta planes y alertas. Registra intervenciones y repuestos utilizados.', page: 'Mantenimiento' },
  { title: 'Inventario', description: 'Controla cantidades, mínimos, números de serie y movimientos de repuestos.', page: 'Inventario' },
  { title: 'Reportes', description: 'Filtra informes de vuelos o mantenimientos y descarga resultados CSV.', page: 'Reportes' },
  { title: 'Auditoría', description: 'Revisa eventos e historial de cambios según el permiso asignado.', page: 'Auditoría' },
  { title: 'Configuración', description: 'Administra miembros de la organización, roles y acceso al sistema.', page: 'Configuración' },
]

function HelpCenter({ open, onClose, onNavigate }: { open: boolean; onClose: () => void; onNavigate: (page: string) => void }) {
  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, open])

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="help-center-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose()
        }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.section className="help-center-dialog" role="dialog" aria-modal="true" aria-labelledby="help-center-title" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}>
            <header className="help-center-heading">
              <span className="help-center-mark"><CircleHelp size={20} /></span>
              <div><h2 id="help-center-title">Centro de ayuda</h2><p>Guía rápida para usar Sky Logic</p></div>
              <button className="icon-button" type="button" aria-label="Cerrar centro de ayuda" onClick={onClose}><X size={18} /></button>
            </header>
            <div className="help-center-content">
              <p className="help-center-intro">Selecciona una sección para abrirla. Los datos visibles dependen de los permisos de tu cuenta.</p>
              <div className="help-center-topics">
                {helpTopics.map(({ title, description, page: targetPage }) => (
                  <button type="button" className="help-center-topic" key={targetPage} onClick={() => onNavigate(targetPage)}>
                    <span><strong>{title}</strong><small>{description}</small></span><ArrowUpRight size={15} />
                  </button>
                ))}
              </div>
              <div className="help-center-note"><ShieldCheck size={16} /><span>Si no puedes acceder a una función, solicita al administrador que revise tu rol en Configuración.</span></div>
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function Dashboard({
  stats,
  loading,
  error,
  flightData,
  droneSeries,
  flightHours,
  fleet,
  recentOperations,
  statusNames,
  reducedMotion,
  canManageUsers,
  onNavigate,
  onRegisterPerson,
}: {
  stats: DashboardStats
  loading: boolean
  error: string
  flightData: FlightActivity[]
  droneSeries: DroneSeries[]
  flightHours: number
  fleet: FleetDrone[]
  recentOperations: RecentOperation[]
  statusNames: Record<string, string>
  reducedMotion: boolean
  canManageUsers: boolean
  onNavigate: (page: string) => void
  onRegisterPerson: () => void
}) {
  const [flightPeriod, setFlightPeriod] = useState<FlightPeriod>('all')
  const [today] = useState(() => getBogotaDateKey(new Date()))
  const flightChart = useMemo(() => {
    const periodDays: Record<Exclude<FlightPeriod, 'all'>, number> = { '7d': 7, '30d': 30, '90d': 90 }
    const startDay = flightPeriod === 'all' || flightData.length === 0
      ? ''
      : shiftDateKey(today, -(periodDays[flightPeriod] - 1))
    const activities = flightData.filter((activity) =>
      !startDay || getBogotaDateKey(new Date(activity.logged_at)) >= startDay,
    )
    const monthly = flightPeriod === 'all'
    const firstActivityDay = activities
      .map((activity) => getBogotaDateKey(new Date(activity.logged_at)))
      .sort()[0]
    const startKey = monthly
      ? firstActivityDay?.slice(0, 7) ?? ''
      : startDay
    const endKey = monthly ? today.slice(0, 7) : today
    const keys: string[] = []
    if (startKey) {
      let current = startKey
      while (current <= endKey) {
        keys.push(current)
        current = monthly ? shiftMonthKey(current, 1) : shiftDateKey(current, 1)
      }
    }
    const namesById = new Map(droneSeries.map((drone) => [drone.id, drone.name]))
    const points = new Map(keys.map((key) => {
      const date = new Date(`${key}${monthly ? '-01' : ''}T17:00:00.000Z`)
      const label = monthly
        ? new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', month: 'short', year: '2-digit' }).format(date).replace('.', '')
        : new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', weekday: 'short', day: '2-digit' }).format(date).replace('.', '')
      const point: FlightChartPoint = { day: label }
      for (const drone of droneSeries) point[drone.name] = 0
      return [key, point]
    }))
    for (const activity of activities) {
      const day = getBogotaDateKey(new Date(activity.logged_at))
      const key = monthly ? day.slice(0, 7) : day
      const point = points.get(key)
      const droneName = namesById.get(activity.drone_asset_id)
      if (point && droneName) point[droneName] = Number(point[droneName] ?? 0) + activity.flight_hours
    }
    return {
      data: [...points.values()],
      hours: activities.reduce((sum, activity) => sum + activity.flight_hours, 0),
      hasActivity: activities.length > 0,
    }
  }, [droneSeries, flightData, flightPeriod, today])
  const cards = [
    { title: 'Horas de vuelo acumuladas', value: `${new Intl.NumberFormat('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(flightHours)} h`, label: 'Total registrado en la flota', icon: Clock3, color: 'blue', target: 'Activos' },
    { title: 'Activos registrados', value: stats.assets, label: 'En el inventario central', icon: Boxes, color: 'blue', target: 'Activos' },
    { title: 'Drones', value: stats.drones, label: 'Registrados en la flota', icon: Drone, color: 'cyan', target: 'Activos' },
    { title: 'Operaciones activas', value: stats.activeOperations, label: 'En curso actualmente', icon: Plane, color: 'violet', target: 'Operaciones' },
    { title: 'En mantenimiento', value: stats.maintenance, label: 'Activos no disponibles', icon: Wrench, color: 'amber', target: 'Mantenimiento' },
    { title: 'Baterías disponibles', value: stats.batteriesAvailable, label: 'Listas para asignación', icon: BatteryCharging, color: 'cyan', target: 'Activos' },
    { title: 'Auxiliares disponibles', value: stats.auxiliaryAvailable, label: 'Equipos disponibles en base', icon: PackageCheck, color: 'blue', target: 'Activos' },
  ]

  return (
    <>
      {error && <div className="inline-error" role="alert"><AlertTriangle size={17} /><span>No fue posible cargar el resumen: {error}</span></div>}
      <section className="stats-grid" aria-label="Indicadores">
        {cards.map(({ title, value, label, icon: Icon, color, target }, index) => (
          <motion.button
            key={title}
            className="stat-card"
            onClick={() => onNavigate(target)}
            initial={reducedMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: reducedMotion ? 0 : index * 0.06, duration: 0.32 }}
            whileHover={reducedMotion ? undefined : { y: -3 }}
          >
            <div className="stat-top"><span className={`stat-icon icon-${color}`}><Icon size={18} /></span><span className="stat-trend"><ArrowUpRight size={14} /></span></div>
            <div className="stat-value">{loading ? <span className="skeleton skeleton-number" /> : value}</div>
            <div className="stat-title">{title}</div>
            <div className="stat-label">{label}</div>
          </motion.button>
        ))}
      </section>

      <section className="dashboard-grid">
        <article className="panel flight-panel">
          <div className="panel-heading">
            <div><h2>Actividad de vuelo</h2><p>Horas de vuelo registradas por dron</p></div>
            <div className="chart-range-controls" role="group" aria-label="Periodo de actividad de vuelo">
              {(['7d', '30d', '90d', 'all'] as const).map((period) => (
                <button key={period} type="button" aria-pressed={flightPeriod === period} className={flightPeriod === period ? 'is-selected' : ''} onClick={() => setFlightPeriod(period)}>
                  {period === 'all' ? 'Todo' : `${period.slice(0, -1)} días`}
                </button>
              ))}
            </div>
          </div>
          <div className="chart-summary"><strong>{new Intl.NumberFormat('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(flightChart.hours)} h</strong><span className="chart-period"><Clock3 size={14} /> {loading ? 'Cargando datos…' : flightChart.hasActivity ? flightPeriodLabel(flightPeriod) : 'Sin registros de vuelo en el período'}</span></div>
          <div className="chart-wrap">
            <Suspense fallback={<div className="chart-loading">Cargando gráfica…</div>}>
              <FlightChart data={flightChart.data} series={droneSeries} loading={loading} />
            </Suspense>
          </div>
          <div className="chart-legend">{droneSeries.map((drone) => <span key={drone.id}><i style={{ backgroundColor: drone.color }} /> {drone.name}</span>)}<button onClick={() => onNavigate('Operaciones')}>Ver operaciones <ArrowUpRight size={14} /></button></div>
        </article>

        <article className="panel fleet-panel">
          <div className="panel-heading">
            <div><h2>Estado de la flota</h2><p>Disponibilidad de drones</p></div>
            <button className="panel-menu" aria-label="Más opciones">···</button>
          </div>
          <div className="fleet-cards">
            {fleet.map((drone, index) => (
              <div className="fleet-card" key={drone.id}>
                <span className={`fleet-drone-icon fleet-${index}`}><Plane size={19} /></span>
                <div className="fleet-info"><strong>{drone.name}</strong><span>Estado actual</span></div>
                <span className={`fleet-status ${drone.status === 'available' ? 'status-available' : 'status-unknown'}`}><i /> {statusNames[drone.status] ?? drone.status}</span>
              </div>
            ))}
            {fleet.length === 0 && <div className="fleet-empty">No hay drones activos registrados.</div>}
          </div>
          <div className="fleet-note"><span className="note-icon"><Gauge size={16} /></span><span>Registra los activos en la base de datos para ver su disponibilidad y horas acumuladas.</span></div>
          <button className="text-link" onClick={() => onNavigate('Activos')}>Ir a activos <ArrowUpRight size={15} /></button>
        </article>
      </section>

      <section className="lower-grid">
        <article className="panel activity-panel">
          <div className="panel-heading">
            <div><h2>Operaciones recientes</h2><p>Últimas operaciones creadas</p></div>
            <button className="text-link" onClick={() => onNavigate('Auditoría')}>Ver historial <ArrowUpRight size={14} /></button>
          </div>
          {recentOperations.length ? (
            <div className="recent-operations">
              {recentOperations.map((operation) => (
                <div className="recent-operation" key={operation.id}>
                  <span className="recent-operation-icon"><Plane size={16} /></span>
                  <span className="recent-operation-copy"><strong>Operación #{operation.operation_number}</strong><small>{statusNames[operation.status] ?? operation.status}</small></span>
                  <time dateTime={operation.created_at}>{new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: 'short' }).format(new Date(operation.created_at))}</time>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-activity">
              <span className="empty-activity-icon"><ClipboardList size={20} /></span>
              <strong>Sin operaciones recientes</strong>
              <span>Cuando se registren operaciones, aparecerán aquí.</span>
            </div>
          )}
        </article>
        <article className="panel quick-panel">
          <div className="panel-heading"><div><h2>Acceso rápido</h2><p>Acciones frecuentes</p></div></div>
          <div className="quick-actions">
            <button onClick={() => onNavigate('Operaciones')}><span className="quick-icon quick-blue"><ArrowUpRight size={17} /></span><span><strong>Nueva salida</strong><small>Registrar operación</small></span><ChevronDown className="quick-chevron" size={15} /></button>
            <button onClick={() => onNavigate('Activos')}><span className="quick-icon quick-teal"><BatteryCharging size={17} /></span><span><strong>Registrar activo</strong><small>Agregar al inventario</small></span><ChevronDown className="quick-chevron" size={15} /></button>
            <button onClick={() => onNavigate('Mantenimiento')}><span className="quick-icon quick-orange"><Wrench size={17} /></span><span><strong>Nuevo mantenimiento</strong><small>Crear intervención</small></span><ChevronDown className="quick-chevron" size={15} /></button>
            {canManageUsers && <button onClick={onRegisterPerson}><span className="quick-icon quick-blue"><UserPlus size={17} /></span><span><strong>Registrar persona</strong><small>Invitar y asignar acceso</small></span><ChevronDown className="quick-chevron" size={15} /></button>}
          </div>
        </article>
      </section>
    </>
  )
}

function ModulePlaceholder({ page, onBack }: { page: string; onBack: () => void }) {
  const Icon = page === 'Operaciones' ? Plane : page === 'Mantenimiento' ? Wrench : page === 'Inventario' ? PackageCheck : page === 'Auditoría' ? ShieldCheck : page === 'Configuración' ? Settings2 : Boxes
  return (
    <motion.section className="module-placeholder" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <div className="placeholder-icon"><Icon size={23} /></div>
      <span className="eyebrow">MÓDULO SKY LOGIC</span>
      <h2>{page}</h2>
      <p>Esta sección se conectará con los datos centralizados de Sky Logic en la siguiente entrega.</p>
      <button className="primary-button" onClick={onBack}>Volver al resumen <ArrowDownLeft size={16} /></button>
    </motion.section>
  )
}

export default App
