import { useId, useState, type ReactNode } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useApp } from '../engine/AppContext'
import { Avatar, Badge, RoleBadge } from './ui'
import {
  getVisibleSidebarGroups,
  resolveActiveNav,
  type SidebarGroupId,
} from './sidebarConfig'
import { SIDEBAR_GROUP_ICONS, SIDEBAR_ITEM_ICONS } from './sidebarIcons'
import { IconLogOut, IconMenu, IconX } from './icons'

const LS_SIDEBAR_COLLAPSED = 'homypack_sidebar_collapsed'

function loadCollapsed(): boolean {
  try {
    return localStorage.getItem(LS_SIDEBAR_COLLAPSED) === '1'
  } catch {
    return false
  }
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-200 ease-out ${
        open ? 'rotate-180 text-brand-700' : ''
      }`}
    >
      <path d="m6 8 4 4 4-4" />
    </svg>
  )
}

function SidebarContent({
  collapsed = false,
  onToggleCollapse,
  onNavigate,
}: {
  collapsed?: boolean
  onToggleCollapse?: () => void
  onNavigate?: () => void
}) {
  const { user, logout, mode } = useApp()
  const navigate = useNavigate()
  const location = useLocation()
  const idPrefix = useId()

  const groups = user ? getVisibleSidebarGroups(user.role) : []

  const active = resolveActiveNav(groups, location.pathname, location.search)

  const routeKey = `${location.pathname}${location.search}`
  const [prevRouteKey, setPrevRouteKey] = useState(routeKey)
  const [openGroupId, setOpenGroupId] = useState<SidebarGroupId | null>(active.groupId)

  if (routeKey !== prevRouteKey) {
    setPrevRouteKey(routeKey)
    if (active.groupId) {
      setOpenGroupId(active.groupId)
    }
  }

  if (!user) return null

  const toggleGroup = (groupId: SidebarGroupId) => {
    if (collapsed && onToggleCollapse) {
      onToggleCollapse()
      setOpenGroupId(groupId)
      return
    }
    setOpenGroupId((prev) => (prev === groupId ? null : groupId))
  }

  return (
    <div className="flex h-full select-none flex-col">
      {/* Blok logo sidebar — tinggi 56px (h-14) dengan border bawah 1px --color-line */}
      <div
        className={`flex h-14 shrink-0 items-center border-b border-line ${
          collapsed ? 'justify-center px-2' : 'justify-between gap-2 px-4'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-sm font-semibold text-white">
            H
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold leading-5 text-ink">HOMYPACK ERP</p>
              <p className="truncate text-xs leading-4 text-ink-subtle">KPI Mesin Pond</p>
            </div>
          )}
        </div>

        {onToggleCollapse && !collapsed && (
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Ciutkan sidebar"
            aria-label="Ciutkan sidebar"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition duration-100 hover:bg-slate-100 hover:text-ink"
          >
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
              <path d="M13 5l-5 5 5 5" />
              <path d="M7 5v10" />
            </svg>
          </button>
        )}
      </div>

      {onToggleCollapse && collapsed && (
        <div className="flex justify-center border-b border-line py-2">
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Perluas sidebar"
            aria-label="Perluas sidebar"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition duration-100 hover:bg-slate-100 hover:text-ink"
          >
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
              <path d="M7 5l5 5-5 5" />
              <path d="M13 5v10" />
            </svg>
          </button>
        </div>
      )}

      {/* Area menu */}
      <nav aria-label="Navigasi utama" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {groups.map((group) => {
          const hasActiveChild = active.groupId === group.id
          const rowClass = `flex h-11 w-full items-center rounded-lg text-sm transition-colors duration-150 ease-out lg:h-10 ${
            collapsed ? 'justify-center px-2' : 'gap-3 px-3'
          }`
          const iconClass = hasActiveChild ? 'text-brand-600' : 'text-ink-muted'

          // Hanya satu submenu yang boleh dilihat role ini: tautan langsung.
          if (group.items.length === 1) {
            return (
              <Link
                key={group.id}
                to={group.items[0].to}
                onClick={onNavigate}
                aria-current={hasActiveChild ? 'page' : undefined}
                aria-label={collapsed ? group.label : undefined}
                title={collapsed ? group.label : undefined}
                className={`${rowClass} ${
                  hasActiveChild
                    ? 'bg-brand-50 font-semibold text-brand-700'
                    : 'font-medium text-ink hover:bg-slate-100'
                }`}
              >
                <span className={iconClass}>{SIDEBAR_GROUP_ICONS[group.id]}</span>
                {!collapsed && <span className="truncate">{group.label}</span>}
              </Link>
            )
          }

          const isOpen = !collapsed && openGroupId === group.id
          const panelId = `${idPrefix}-${group.id}`

          return (
            <div key={group.id}>
              <button
                type="button"
                onClick={() => toggleGroup(group.id)}
                aria-expanded={isOpen}
                aria-controls={collapsed ? undefined : panelId}
                aria-label={collapsed ? group.label : undefined}
                title={collapsed ? group.label : undefined}
                className={`${rowClass} ${
                  hasActiveChild
                    ? `font-semibold text-ink hover:bg-slate-100 ${isOpen ? '' : 'bg-brand-50'}`
                    : 'font-medium text-ink hover:bg-slate-100'
                }`}
              >
                <span className={iconClass}>{SIDEBAR_GROUP_ICONS[group.id]}</span>
                {!collapsed && (
                  <>
                    <span className="min-w-0 flex-1 truncate text-left">{group.label}</span>
                    <ChevronIcon open={isOpen} />
                  </>
                )}
              </button>

              {!collapsed && (
                <div
                  id={panelId}
                  inert={!isOpen}
                  className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                    isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                  }`}
                >
                  <div className="overflow-hidden">
                    <div className="ml-[21px] space-y-0.5 border-l border-line py-1 pl-2.5">
                      {group.items.map((item) => {
                        const isItemActive = active.itemId === item.id
                        return (
                          <Link
                            key={item.id}
                            to={item.to}
                            onClick={onNavigate}
                            aria-current={isItemActive ? 'page' : undefined}
                            className={`flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors duration-150 ease-out lg:h-9 ${
                              isItemActive
                                ? 'bg-brand-50 font-medium text-brand-700'
                                : 'text-ink-muted hover:bg-slate-100 hover:text-ink'
                            }`}
                          >
                            {SIDEBAR_ITEM_ICONS[item.id]}
                            <span className="truncate">{item.label}</span>
                          </Link>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </nav>

      {/* Footer profil & mode */}
      <div className="border-t border-line p-3">
        {!collapsed && (
          <div className="mb-2.5 flex items-center gap-2 rounded-lg bg-surface-muted px-2.5 py-1.5">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                mode === 'firebase' ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            <span className="truncate text-xs font-medium text-ink-muted">
              {mode === 'firebase' ? 'Firebase Live (Firestore)' : 'Mode Demo — lokal'}
            </span>
          </div>
        )}

        <div className={`flex items-center ${collapsed ? 'flex-col gap-2' : 'gap-2.5'}`}>
          <Avatar name={user.name} size={collapsed ? 'sm' : 'md'} />
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink">{user.name}</p>
              <div className="mt-0.5">
                <RoleBadge role={user.role} />
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={async () => {
              await logout()
              navigate('/login', { replace: true })
            }}
            title="Logout"
            aria-label="Logout"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-muted transition duration-100 hover:bg-slate-100 hover:text-rose-600"
          >
            <IconLogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  )
}

export default function Layout({ children }: { children?: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState<boolean>(loadCollapsed)
  const { user } = useApp()

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(LS_SIDEBAR_COLLAPSED, next ? '1' : '0')
      } catch {
        /* abaikan */
      }
      return next
    })
  }

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Sidebar desktop: 256px (w-64) atau ciut 68px */}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-40 hidden border-r border-line bg-sidebar transition-[width] duration-200 ease-out lg:block ${
          collapsed ? 'w-[68px]' : 'w-64'
        }`}
      >
        <SidebarContent collapsed={collapsed} onToggleCollapse={toggleCollapsed} />
      </aside>

      {/* Sidebar mobile drawer: 288px (w-72), overlay 30% */}
      <div
        className={`fixed inset-0 z-50 lg:hidden ${
          mobileOpen ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
        inert={!mobileOpen}
      >
        <div
          className={`absolute inset-0 bg-slate-950/30 transition-opacity duration-200 ${
            mobileOpen ? 'opacity-100' : 'opacity-0'
          }`}
          onClick={() => setMobileOpen(false)}
        />
        <aside
          className={`absolute inset-y-0 left-0 w-72 border-r border-line bg-sidebar shadow-overlay transition-transform duration-200 ease-out ${
            mobileOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition hover:bg-slate-100 hover:text-ink"
            aria-label="Tutup menu"
          >
            <IconX className="h-5 w-5" />
          </button>
          <SidebarContent onNavigate={() => setMobileOpen(false)} />
        </aside>
      </div>

      {/* Konten */}
      <div
        className={`transition-[padding] duration-200 ease-out ${
          collapsed ? 'lg:pl-[68px]' : 'lg:pl-64'
        }`}
      >
        <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-surface px-4 sm:px-6">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted transition duration-100 hover:bg-slate-100 hover:text-ink lg:hidden"
            aria-label="Buka menu"
          >
            <IconMenu className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold leading-5 text-ink">
              KPI Produksi Mesin Pond
            </p>
            <p className="hidden truncate text-xs leading-4 text-ink-subtle sm:block">
              {new Date().toLocaleDateString('id-ID', {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric',
              })}
              {user ? ` · ${user.name}` : ''}
            </p>
          </div>
          <div className="hidden sm:block">
            <Badge tone="info" dotColor="bg-emerald-500">
              Mesin Pond #1 — 1 unit
            </Badge>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
          {children ?? <Outlet />}
        </main>

        <footer className="no-print px-6 pb-8 pt-2 text-center text-xs text-ink-subtle">
          HOMYPACK ERP · Modul KPI Produksi Mesin Pond
        </footer>
      </div>
    </div>
  )
}
