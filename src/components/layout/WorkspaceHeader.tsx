'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bell,
  Menu,
  PanelLeftOpen,
  PanelLeftClose,
  Search,
  Building2,
  CalendarDays,
  RefreshCw,
  QrCode,
  LogOut,
  CheckCheck,
  AlertTriangle,
  Clock,
  ArrowRight,
  Play,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useNav } from '@/context/NavContext';
import { canAccessRoute, isDepartmentManagerRole, isDepartmentStaffRole, normalizeRole } from '@/lib/constants/roles';
import {
  resolveWorkTrade,
  resolveUserTrade,
  isCategoryAllowedForUser,
  getUserAllowedCategories,
  isRepairExplicitlyTargetedToUser,
  isRepairTargetedToOtherDepartment,
  isAccountsDepartment,
} from '@/lib/constants/departments';
import {
  getFactoryUnitsFromSettings,
  isUserAdmin,
  matchesUnit,
} from '@/lib/constants/units';
import {
  subscribeMachines,
  subscribeRepairs,
  subscribePPMSchedules,
  subscribeNotifications,
  acknowledgeAppNotification,
  startPPMTask,
} from '@/lib/services/cmmsService';
import type { AppNotification, Machine, PPMSchedule, RepairTicket } from '@/types/cmms';
import { textValue } from '@/lib/textValue';
import { ScanModal } from '@/components/scan/ScanModal';
import { CameraScannerModal } from '@/components/scan/CameraScannerModal';

interface WorkspaceRouteItem {
  label: string;
  href: string;
  group: string;
  keywords: string;
}

const WORKSPACE_ROUTES: WorkspaceRouteItem[] = [
  { label: 'Admin Dashboard', href: '/dashboard', group: 'Overview', keywords: 'overview home kpi dashboard' },
  { label: 'Team Overview', href: '/dashboard/calendar', group: 'Operations', keywords: 'team calendar technician history' },
  { label: 'Unit Relocation Requests', href: '/dashboard/relocation-requests', group: 'Operations', keywords: 'relocate transfer unit line approval' },
  { label: 'Quotation Approvals', href: '/dashboard/quotation-approvals', group: 'Operations', keywords: 'quotation approval ceo review attachment capex' },
  { label: 'Process In-Charges', href: '/dashboard/mechanic-roster', group: 'Operations', keywords: 'roster custody tools mechanic' },
  { label: 'PPM Scheduler', href: '/dashboard/ppm-scheduler', group: 'Operations', keywords: 'preventive maintenance schedule ppm' },
  { label: 'Pending Actions', href: '/dashboard/pending-actions', group: 'Operations', keywords: 'pending overdue urgent tasks' },
  { label: 'Daily Report', href: '/dashboard/daily-report', group: 'Reports', keywords: 'daily report shift downtime export' },
  { label: 'Notifications', href: '/dashboard/messages', group: 'Alerts', keywords: 'messages alerts reminders notifications' },
  { label: 'T&A', href: '/dashboard/history', group: 'TNA', keywords: 'history completed works audit' },
  { label: 'Asset', href: '/dashboard/asset-types', group: 'Asset Management', keywords: 'equipment fleet asset types' },
  { label: 'Asset Registration', href: '/dashboard/machines', group: 'Asset Management', keywords: 'machines qr register import' },
  { label: 'Mechanic Indents', href: '/dashboard/store-inbox', group: 'Store & Spares', keywords: 'store inbox requisitions indents' },
  { label: 'Issue Spare (Locations)', href: '/dashboard/store-issue', group: 'Store & Spares', keywords: 'issue move spare factory unit zone location' },
  { label: 'Stock Maintenance', href: '/dashboard/inventory', group: 'Store & Spares', keywords: 'inventory spares stock parts' },
  { label: 'Department KPI', href: '/dashboard/kpi', group: 'People', keywords: 'kpi metrics performance' },
  { label: 'Active TNAs', href: '/dashboard/active-tna', group: 'Department', keywords: 'active tna milestones' },
  { label: 'Allowance', href: '/dashboard/allowance', group: 'Department', keywords: 'allowance budget cost' },
  { label: 'Assign Task', href: '/dashboard/assign-task', group: 'Department', keywords: 'assign task dispatch' },
  { label: 'Settings', href: '/dashboard/settings', group: 'People', keywords: 'settings users units departments' },
];

function HeaderClock() {
  const [istTime, setIstTime] = useState<string>('--:--:-- -- IST');

  useEffect(() => {
    const update = () => {
      try {
        const formatted = new Intl.DateTimeFormat('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        }).format(new Date());
        setIstTime(`${formatted.toUpperCase()} IST`);
      } catch {
        setIstTime(new Date().toLocaleTimeString());
      }
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <time className="hidden xl:inline-flex items-center pl-2.5 ml-1 border-l border-slate-200 font-mono tabular-nums text-[11px] font-bold text-slate-700 whitespace-nowrap">
      {istTime}
    </time>
  );
}

export function WorkspaceHeader() {
  const router = useRouter();
  const { user, role, logout } = useAuth();
  const {
    isNavHidden,
    toggleNav,
    openMobileNav,
    selectedUnit,
    setSelectedUnit,
    ticketDate,
    setTicketDate,
    triggerRefresh,
  } = useNav();

  const [machines, setMachines] = useState<Machine[]>([]);
  const [repairs, setRepairs] = useState<RepairTicket[]>([]);
  const [ppmSchedules, setPpmSchedules] = useState<PPMSchedule[]>([]);
  const [appNotifs, setAppNotifs] = useState<AppNotification[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isBellOpen, setIsBellOpen] = useState(false);
  const [readAlertIds, setReadAlertIds] = useState<Set<string>>(new Set());
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [isScanModalOpen, setIsScanModalOpen] = useState(false);
  const [isCameraModalOpen, setIsCameraModalOpen] = useState(false);

  const searchContainerRef = useRef<HTMLDivElement>(null);
  const bellContainerRef = useRef<HTMLDivElement>(null);

  const companySlug = textValue(user?.companySlug || 'esstee').toLowerCase();
  const currentRole = useMemo(() => normalizeRole(user?.role || role), [user?.role, role]);
  const canSwitchUnits = useMemo(() => isUserAdmin(currentRole), [currentRole]);
  const isAccountsOnlyUser =
    Boolean(user) &&
    !['ADMIN', 'ASSET_MANAGER', 'CEO', 'HEAD_MECHANIC_MANAGER'].includes(currentRole) &&
    isAccountsDepartment(user?.department, user?.role);

  // Keep non-admin scoped users locked to their assigned unit
  useEffect(() => {
    if (!canSwitchUnits && user?.unit && user.unit !== 'All Units') {
      setSelectedUnit(user.unit);
    }
  }, [canSwitchUnits, user?.unit, setSelectedUnit]);

  useEffect(() => {
    const uM = subscribeMachines(setMachines);
    const uR = subscribeRepairs(setRepairs);
    const uP = subscribePPMSchedules(setPpmSchedules);
    const uN = subscribeNotifications(setAppNotifs);
    return () => {
      uM();
      uR();
      uP();
      uN();
    };
  }, []);

  // Close dropdowns on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setIsSearchOpen(false);
      }
      if (bellContainerRef.current && !bellContainerRef.current.contains(e.target as Node)) {
        setIsBellOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleGearTrackBack = (event: Event) => {
      if (isCameraModalOpen) {
        event.preventDefault();
        setIsCameraModalOpen(false);
        return;
      }
      if (isScanModalOpen) {
        event.preventDefault();
        setIsScanModalOpen(false);
        return;
      }
      if (isBellOpen) {
        event.preventDefault();
        setIsBellOpen(false);
        return;
      }
      if (isSearchOpen) {
        event.preventDefault();
        setIsSearchOpen(false);
      }
    };
    window.addEventListener('geartrack-back', handleGearTrackBack);
    return () => {
      window.removeEventListener('geartrack-back', handleGearTrackBack);
    };
  }, [isCameraModalOpen, isScanModalOpen, isBellOpen, isSearchOpen]);

  // Accessible routes filtered by role & search query
  const searchResults = useMemo(() => {
    const accessible = WORKSPACE_ROUTES.filter((r) => canAccessRoute(currentRole, r.href, user?.department));
    const q = searchQuery.trim().toLowerCase();
    if (!q) return accessible.slice(0, 8);
    return accessible
      .filter((r) => `${r.label} ${r.group} ${r.keywords}`.toLowerCase().includes(q))
      .slice(0, 8);
  }, [currentRole, searchQuery, user]);

  // Unit options with live machine counts
  const unitOptions = useMemo(() => {
    const configured = getFactoryUnitsFromSettings();
    const names = new Set<string>(['UNIT - 1', 'UNIT-2']);
    configured.forEach((u) => {
      if (u.code) names.add(u.code);
    });
    machines.forEach((m) => {
      if (m.unit && m.unit.trim() && m.unit !== 'All Units') names.add(m.unit.trim());
    });
    if (user?.unit && user.unit !== 'All Units') names.add(user.unit);

    return Array.from(names).map((unitName) => ({
      name: unitName,
      count: machines.filter((m) => matchesUnit(m.unit, unitName)).length,
    }));
  }, [machines, user?.unit]);

  // Combined notifications for the selected unit
  const notificationItems = useMemo(() => {
    const activeUnit = canSwitchUnits ? selectedUnit : user?.unit || selectedUnit;
    const isAll = !activeUnit || activeUnit === 'All Units' || activeUnit === 'ALL';
    const userFull = textValue(user?.name).trim().toLowerCase();
    const userHandle = textValue(user?.username).trim().toLowerCase();
    const userFirst = userFull ? userFull.split(' ')[0] : '';

    const items: Array<{
      id: string;
      kind: 'APP' | 'REMINDER' | 'BREAKDOWN' | 'PPM';
      title: string;
      subtitle: string;
      time: string;
      unread: boolean;
      rawAppId?: string;
      ppm?: PPMSchedule;
      machineId?: string;
      isStarted?: boolean;
      url?: string;
    }> = [];

    appNotifs.forEach((n) => {
      if (isAccountsOnlyUser) {
        const metaType = (n as AppNotification & { meta?: { type?: string } }).meta?.type;
        if (metaType !== 'QUOTATION_APPROVED') return;
      } else if (!isAll && n.targetUnit && !matchesUnit(n.targetUnit, activeUnit)) {
        return;
      }
      const unread = !n.acknowledged && !readAlertIds.has(`app-${n.id}`);
      const metaUrl = (n as AppNotification & { meta?: { url?: string } }).meta?.url;
      items.push({
        id: `app-${n.id}`,
        kind: 'APP',
        title: n.title,
        subtitle: n.message,
        time: n.createdAt ? new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
        unread,
        rawAppId: n.id,
        url: metaUrl,
      });
    });

    if (isAccountsOnlyUser) {
      return items;
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const hasCategoryScope = getUserAllowedCategories(user) !== 'ALL';
    ppmSchedules.forEach((p) => {
      if (p.status === 'COMPLETED') return;
      const m = machines.find((x) => x.id === p.machineId);
      if (!isAll && !matchesUnit(p.unit || m?.unit, activeUnit)) return;
      if (hasCategoryScope && m && !isCategoryAllowedForUser(user, m)) return;

      const assignedLower = textValue(p.assignedTo).trim().toLowerCase();
      const isAssignedToMe =
        Boolean(assignedLower) &&
        ((userFull && (assignedLower === userFull || assignedLower === userFirst)) ||
          (userHandle && assignedLower === userHandle));
      const workTrade = resolveWorkTrade({
        machine: m,
        category: m?.category,
        machineType: m?.type,
        machineId: p.machineId,
        department: m?.department,
        faultCategory: p.task,
        faultDetails: p.technicianNotes,
      });

      const userTrade = resolveUserTrade(user?.role, user?.department);
      if (isDepartmentStaffRole(currentRole) && assignedLower && !isAssignedToMe) return;
      if (isDepartmentStaffRole(currentRole) && !assignedLower && workTrade !== userTrade) return;

      const due = new Date(p.nextDue);
      due.setHours(0, 0, 0, 0);
      const diffDays = Number.isNaN(due.getTime())
        ? 999
        : Math.round((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      const isStarted = p.status === 'IN_PROGRESS' || Boolean(p.startedAt);
      const isOverdue = p.status === 'OVERDUE' || diffDays < 0;
      const isDueToday = diffDays === 0;
      const isDueSoon = p.status === 'DUE_SOON' || (diffDays > 0 && diffDays <= 7);

      if (isOverdue || isDueToday || isDueSoon || isStarted || isAssignedToMe || Boolean(assignedLower)) {
        const id = `ppm-${p.id}`;
        const label = isStarted
          ? 'PPM In Progress'
          : isOverdue
          ? 'PPM Overdue'
          : isDueToday
          ? 'PPM Due Today'
          : isDueSoon
          ? 'PPM Due Soon'
          : 'PPM Assigned';
        items.push({
          id,
          kind: 'PPM',
          title: `${label}: ${p.machineId}`,
          subtitle: `${p.task}${p.assignedTo ? ` • ${p.assignedTo}` : ''} • Due ${p.nextDue}`,
          time: p.nextDue,
          unread: !readAlertIds.has(id),
          ppm: p,
          machineId: p.machineId,
          isStarted,
          url: `/${companySlug}/scan/${encodeURIComponent(p.machineId)}?tab=ppm&ppmId=${encodeURIComponent(p.id)}`,
        });
      }
    });

    repairs.forEach((r) => {
      if (r.status === 'COMPLETED' || r.status === 'REJECTED') return;
      const m = machines.find((x) => x.id === r.machineId);
      if (!isAll && !matchesUnit(r.unit || m?.unit, activeUnit)) return;

      const explicitlyTargeted = isRepairExplicitlyTargetedToUser(r, user);
      const targetedOtherDept =
        (isDepartmentManagerRole(currentRole) || isDepartmentStaffRole(currentRole)) &&
        isRepairTargetedToOtherDepartment(r, user);
      if (targetedOtherDept) return;

      if (
        !explicitlyTargeted &&
        hasCategoryScope &&
        !isCategoryAllowedForUser(user, m || { category: r.assetCategory, type: r.machineType, id: r.machineId })
      ) {
        return;
      }
      const explicitDept = textValue(r.targetDepartment || r.department).trim();
      const workTrade = resolveWorkTrade({
        machine: m,
        category: r.assetCategory || m?.category,
        machineType: r.machineType || m?.type,
        machineId: r.machineId,
        department: explicitDept || m?.department,
        faultCategory: r.faultCategory,
        faultDetails: r.faultDetails,
      });
      const userTrade = resolveUserTrade(user?.role, user?.department);
      if (!explicitlyTargeted && isDepartmentStaffRole(currentRole) && workTrade !== userTrade) {
        return;
      }
      const id = `rep-${r.id}`;
      items.push({
        id,
        kind: 'BREAKDOWN',
        title: `Active Breakdown: ${r.machineId} (${r.line})`,
        subtitle: `${r.faultCategory} • ${explicitDept ? `Dept: ${explicitDept} • ` : ''}${r.attendedBy || r.assignedToManager || 'Unassigned'}`,
        time: r.reportedAt ? new Date(r.reportedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
        unread: !readAlertIds.has(id),
      });
    });

    return items;
  }, [
    appNotifs,
    ppmSchedules,
    repairs,
    machines,
    selectedUnit,
    canSwitchUnits,
    user,
    currentRole,
    isAccountsOnlyUser,
    companySlug,
    readAlertIds,
  ]);

  const unreadCount = useMemo(
    () => notificationItems.filter((i) => i.unread).length,
    [notificationItems]
  );
  const unreadBadgeLabel = unreadCount > 99 ? '99+' : String(unreadCount);

  const handleMarkAllRead = () => {
    const next = new Set(readAlertIds);
    notificationItems.forEach((item) => {
      next.add(item.id);
      if (item.rawAppId) {
        acknowledgeAppNotification(item.rawAppId);
      }
    });
    setReadAlertIds(next);
  };

  const handleRefresh = () => {
    setIsRefreshing(true);
    triggerRefresh();
    router.refresh();
    setTimeout(() => setIsRefreshing(false), 600);
  };

  const handleSignOut = async () => {
    await logout();
    window.location.href = `/${companySlug}/login`;
  };

  const resolveRouteHref = (href: string) =>
    href.startsWith('/dashboard') ? `/${companySlug}${href}` : href;

  return (
    <>
      <header className="workspace-topbar workspace-default-header sticky top-0 z-30 no-print pt-safe flex-wrap lg:flex-nowrap">
        {/* 1. LEFT: Sidebar Toggle + Workspace Search */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1 lg:flex-initial lg:min-w-[270px]">
          <button
            type="button"
            onClick={openMobileNav}
            aria-label="Open navigation menu"
            className="md:hidden min-h-10 min-w-10 flex items-center justify-center rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 transition cursor-pointer shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={toggleNav}
            className="hidden md:flex items-center justify-center p-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition cursor-pointer shrink-0"
            title={isNavHidden ? 'Expand Sidebar' : 'Collapse Sidebar'}
          >
            {isNavHidden ? (
              <PanelLeftOpen className="w-4 h-4 text-emerald-600" />
            ) : (
              <PanelLeftClose className="w-4 h-4 text-slate-500" />
            )}
          </button>

          {/* Workspace Search (hidden for Accounts-only users) */}
          {!isAccountsOnlyUser && (
          <div ref={searchContainerRef} className="workspace-header-search relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setIsSearchOpen(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setIsSearchOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && searchResults.length > 0) {
                  setIsSearchOpen(false);
                  router.push(resolveRouteHref(searchResults[0].href));
                }
              }}
              placeholder="Search pages, reports, equipment…"
              className="w-full pl-8 pr-7 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-emerald-500 outline-none transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            {isSearchOpen && (
              <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-2xl shadow-xl py-1.5 z-50 max-h-72 overflow-y-auto">
                {searchResults.length === 0 ? (
                  <div className="px-3.5 py-2.5 text-xs text-slate-400">No matching pages found.</div>
                ) : (
                  searchResults.map((item) => (
                    <button
                      key={item.href}
                      type="button"
                      onClick={() => {
                        setIsSearchOpen(false);
                        setSearchQuery('');
                        router.push(resolveRouteHref(item.href));
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-emerald-50 flex items-center justify-between gap-2 text-xs cursor-pointer"
                    >
                      <span className="font-semibold text-slate-800">{item.label}</span>
                      <span className="text-[10px] font-bold uppercase text-slate-400">{item.group}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
          )}
        </div>

        {/* 2. CENTER: Global Unit & Date Filters + Inline Live IST Clock */}
        <div className="workspace-header-filters flex items-center gap-2 flex-wrap justify-center order-3 lg:order-2 w-full lg:w-auto">
          {!isAccountsOnlyUser && (
            <>
              {/* Unit Filter */}
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs">
                <Building2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <select
                  value={canSwitchUnits ? selectedUnit : user?.unit || selectedUnit}
                  disabled={!canSwitchUnits}
                  onChange={(e) => setSelectedUnit(e.target.value)}
                  aria-label="Filter plant unit"
                  className="bg-transparent font-bold text-slate-800 outline-none cursor-pointer disabled:cursor-not-allowed text-xs"
                >
                  <option value="All Units">All Units ({machines.length})</option>
                  {unitOptions.map((u) => (
                    <option key={u.name} value={u.name}>
                      {u.name} ({u.count})
                    </option>
                  ))}
                </select>
              </div>

              {/* Date Filter (IST) + Inline Live IST Clock */}
              <div className="workspace-header-date flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs">
                <CalendarDays className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <input
                  type="date"
                  value={ticketDate}
                  onChange={(e) => setTicketDate(e.target.value)}
                  aria-label="Filter tickets by IST date"
                  className="bg-transparent font-mono font-bold text-slate-800 outline-none text-xs"
                />
                {ticketDate && (
                  <button
                    type="button"
                    onClick={() => setTicketDate('')}
                    className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    title="Clear date filter"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <HeaderClock />
              </div>
            </>
          )}
        </div>

        {/* 3. RIGHT: Topbar Actions (NotificationBell, Refresh, QR Scan, User/Sign Out) */}
        <div className="workspace-topbar-actions flex items-center gap-1.5 sm:gap-2 shrink-0 order-2 lg:order-3">
          {!isAccountsOnlyUser && (
            <button
              type="button"
              onClick={() => setIsScanModalOpen(true)}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs font-bold cursor-pointer"
              title="Scan Machine QR"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Scan</span>
            </button>
          )}

          {/* NotificationBell */}
          <div ref={bellContainerRef} className="relative">
            <button
              type="button"
              onClick={() => setIsBellOpen((prev) => !prev)}
              aria-label="View notifications"
              className="relative p-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 hover:text-slate-900 transition cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold flex items-center justify-center">
                  {unreadBadgeLabel}
                </span>
              )}
            </button>

            {isBellOpen && (
              <div
                id="workspace-notification-panel"
                className="workspace-notification-panel absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-2xl shadow-2xl z-50 overflow-hidden"
              >
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                  <div>
                    <div className="text-xs font-extrabold text-slate-900">Notifications &amp; Reminders</div>
                    <div className="text-[10px] text-slate-500 font-mono">
                      {selectedUnit === 'All Units' ? 'All Units' : selectedUnit} &bull; {unreadCount} unread
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="text-[11px] font-bold text-emerald-700 hover:text-emerald-800 flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>Mark all as read</span>
                  </button>
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                  {notificationItems.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400">
                      No active notifications for this unit.
                    </div>
                  ) : (
                    notificationItems.slice(0, 12).map((item) => (
                      <div
                        key={item.id}
                        className={`px-4 py-3 text-xs space-y-1 ${item.unread ? 'bg-indigo-50/40' : 'bg-white'}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-800 flex items-center gap-1.5 truncate">
                            {item.kind === 'BREAKDOWN' ? (
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                            ) : (
                              <Clock className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                            )}
                            <span className="truncate">{item.title}</span>
                          </span>
                          <span className="font-mono text-[10px] text-slate-400 shrink-0">{item.time}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 line-clamp-2">{item.subtitle}</p>
                        {item.ppm ? (
                          <div className="pt-1 flex justify-end">
                            <button
                              type="button"
                              onClick={async () => {
                                await startPPMTask(item.ppm!.id, user?.name || 'Technician');
                                setIsBellOpen(false);
                                router.push(
                                  item.url ||
                                    `/${companySlug}/scan/${encodeURIComponent(item.ppm!.machineId)}?tab=ppm&ppmId=${encodeURIComponent(item.ppm!.id)}`
                                );
                              }}
                              className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Play className="w-3 h-3" />
                              <span>{item.isStarted ? 'Open Checklist' : 'Start'}</span>
                            </button>
                          </div>
                        ) : item.url ? (
                          <div className="pt-1 flex justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                setIsBellOpen(false);
                                router.push(item.url!);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <span>Open Checklist</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ))
                  )}
                </div>

                <Link
                  href={`/${companySlug}/dashboard/messages`}
                  onClick={() => setIsBellOpen(false)}
                  className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center justify-center gap-1.5"
                >
                  <span>View all in Notifications</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            )}
          </div>

          {/* Refresh Button */}
          <button
            type="button"
            onClick={handleRefresh}
            aria-label="Refresh workspace"
            title="Reload workspace state"
            className="p-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 hover:text-slate-900 transition cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-emerald-600' : ''}`} />
          </button>

          {/* User Badge + Sign Out */}
          <div className="hidden sm:flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-xl py-1 pl-2 pr-1">
            <div
              className="flex items-center justify-center w-6 h-6 rounded-lg bg-emerald-600 text-white font-bold text-[11px] uppercase"
              title={user?.name || 'My Account'}
            >
              {user?.name?.charAt(0).toUpperCase() || 'A'}
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              className="p-1 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition cursor-pointer"
              title="Sign Out"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      <ScanModal
        isOpen={isScanModalOpen}
        onClose={() => setIsScanModalOpen(false)}
        onOpenLiveScanner={() => {
          setIsScanModalOpen(false);
          setIsCameraModalOpen(true);
        }}
      />

      <CameraScannerModal
        isOpen={isCameraModalOpen}
        onClose={() => setIsCameraModalOpen(false)}
      />
    </>
  );
}
