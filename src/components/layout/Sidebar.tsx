'use client';

import { textValue } from '@/lib/textValue';
import { tenantPreferences } from '@/lib/tenantPreferences';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Boxes,
  History,
  CalendarCheck,
  Layers,
  LogOut,
  Package,
  PackageCheck,
  X,
  LayoutDashboard,
  QrCode,
  IndianRupee,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Clock,
  Activity,
  Award,
  LayoutGrid,
  ArrowRightLeft,
  FileCheck2,
  UserPlus,
  TrendingUp,
  PhoneCall,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useNav } from '@/context/NavContext';
import {
  canAccessRoute,
  isDepartmentManagerRole,
  isDepartmentStaffRole,
  normalizeRole,
} from '@/lib/constants/roles';
import {
  formatCategoryScopeLabel,
  isAccountsDepartment,
  isOverallCategoryAdmin,
} from '@/lib/constants/departments';
import {
  subscribeParts,
  subscribeRepairs,
  subscribeRequisitions,
  subscribePPMSchedules,
} from '@/lib/services/cmmsService';
import { GearTrackLogo } from './GearTrackLogo';

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number | string | null;
  badgeColor?: string;
}

interface NavSection {
  title?: string;
  items: NavItem[];
}

const DEPARTMENT_MENU_GROUPS: NavItem[] = [
  { label: 'Active TNAs', href: '/dashboard/active-tna', icon: Layers },
  { label: 'Allowance', href: '/dashboard/allowance', icon: IndianRupee },
  { label: 'Assign Task', href: '/dashboard/assign-task', icon: UserPlus },
];

export function Sidebar() {
  const pathname = usePathname() || '';
  const router = useRouter();
  const { user, role, logout } = useAuth();
  const { isNavHidden, showNav, hideNav, isMobileOpen, closeMobileNav } = useNav();

  const [lowStockCount, setLowStockCount] = useState<number>(0);
  const [pendingTicketsCount, setPendingTicketsCount] = useState<number>(0);
  const [pendingPpmCount, setPendingPpmCount] = useState<number>(0);
  const [activeInChargesCount, setActiveInChargesCount] = useState<number>(0);
  const [pendingStoreCount, setPendingStoreCount] = useState<number>(0);

  const [departmentNavigation, setDepartmentNavigation] = useState<Record<string, boolean>>({});
  const [userNavigation, setUserNavigation] = useState<Record<string, boolean>>({});

  const companySlug = textValue(user?.companySlug || 'esstee').toLowerCase();

  const handleSignOut = async () => {
    await logout();
    window.location.href = `/${companySlug}/login`;
  };

  useEffect(() => {
    const readNavPrefs = () => {
      try {
        const deptRaw = tenantPreferences.getItem('cmms_department_navigation');
        const userRaw = tenantPreferences.getItem('cmms_user_navigation');
        setDepartmentNavigation({
          ...(deptRaw ? JSON.parse(deptRaw) : {}),
          ...(user?.departmentNavigation || {}),
        });
        setUserNavigation({
          ...(userRaw ? JSON.parse(userRaw) : {}),
          ...(user?.userNavigation || {}),
        });
      } catch {
        setDepartmentNavigation(user?.departmentNavigation || {});
        setUserNavigation(user?.userNavigation || {});
      }
    };
    readNavPrefs();
    window.addEventListener('storage', readNavPrefs);
    return () => window.removeEventListener('storage', readNavPrefs);
  }, [user?.departmentNavigation, user?.userNavigation]);

  useEffect(() => {
    const unsubParts = subscribeParts((parts) => {
      setLowStockCount(parts.filter((p) => p.stock <= p.minStock).length);
    });

    const unsubRepairs = subscribeRepairs((repairs) => {
      const pendingTickets = repairs.filter((r) => r.status !== 'COMPLETED' && r.status !== 'REJECTED');
      setPendingTicketsCount(pendingTickets.length);

      const activeInCharges = new Set(
        pendingTickets
          .map((r) => r.attendedBy || (r as unknown as { assignedTo?: string }).assignedTo)
          .filter((n): n is string => Boolean(n && n.trim()))
      );
      setActiveInChargesCount(activeInCharges.size);
    });

    const unsubPpm = subscribePPMSchedules((ppms) => {
      setPendingPpmCount(ppms.filter((p) => p.status !== 'COMPLETED').length);
    });

    const unsubReqs = subscribeRequisitions((reqs) => {
      setPendingStoreCount(reqs.filter((r) => r.status !== 'FULFILLED' && r.status !== 'REJECTED').length);
    });

    return () => {
      unsubParts();
      unsubRepairs();
      unsubPpm();
      unsubReqs();
    };
  }, []);

  useEffect(() => {
    closeMobileNav();
  }, [pathname, closeMobileNav]);

  useEffect(() => {
    if (!isMobileOpen || typeof window === 'undefined') return;
    const handleGearTrackBack = (event: Event) => {
      event.preventDefault();
      closeMobileNav();
    };
    window.addEventListener('geartrack-back', handleGearTrackBack);
    return () => {
      window.removeEventListener('geartrack-back', handleGearTrackBack);
    };
  }, [isMobileOpen, closeMobileNav]);

  const currentRole = useMemo(() => normalizeRole(user?.role || role), [user?.role, role]);

  const todayGreeting = useMemo(() => {
    try {
      const dayName = new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(new Date());
      const username =
        user?.name ||
        user?.username ||
        (currentRole === 'ADMIN'
          ? 'Administrator'
          : currentRole === 'CEO'
            ? 'Executive Director'
            : 'Technician');
      return `Happy ${dayName}, ${username}!`;
    } catch {
      return `Happy Day, ${user?.name || 'Operations'}!`;
    }
  }, [currentRole, user]);

  const navSections: NavSection[] = useMemo(() => {
    const buildSections = (): NavSection[] => {
      // 1. ADMIN / ASSET_MANAGER / HEAD_MECHANIC_MANAGER
      if (
        currentRole === 'ADMIN' ||
        currentRole === 'ASSET_MANAGER' ||
        currentRole === 'HEAD_MECHANIC_MANAGER'
      ) {
        const isAssetManager = currentRole === 'ASSET_MANAGER';
        return [
          {
            items: [
              { label: 'Admin Dashboard', href: '/dashboard', icon: TrendingUp },
              { label: 'Team Overview', href: '/dashboard/calendar', icon: LayoutGrid },
              ...(isAssetManager
                ? [
                    {
                      label: 'Process In-Charges',
                      href: '/dashboard/mechanic-roster',
                      icon: Activity,
                      badge: activeInChargesCount > 0 ? activeInChargesCount : null,
                      badgeColor: 'bg-indigo-100 text-indigo-700',
                    },
                  ]
                : []),
              {
                label: 'Unit Relocation Requests',
                href: '/dashboard/relocation-requests',
                icon: ArrowRightLeft,
              },
              ...(currentRole === 'ADMIN' ||
              currentRole === 'ASSET_MANAGER' ||
              currentRole === 'HEAD_MECHANIC_MANAGER'
                ? [{ label: 'Quotation Approvals', href: '/dashboard/quotation-approvals', icon: FileCheck2 }]
                : []),
              {
                label: 'PPM Scheduler',
                href: '/dashboard/ppm-scheduler',
                icon: CalendarCheck,
                badge: pendingPpmCount > 0 ? pendingPpmCount : null,
                badgeColor: 'bg-amber-100 text-amber-800',
              },
            ],
          },
          {
            title: 'TNA',
            items: [{ label: 'T&A', href: '/dashboard/history', icon: History }],
          },
          {
            title: 'Asset Management',
            items: [
              { label: 'Asset', href: '/dashboard/asset-types', icon: Boxes },
              { label: 'Asset Registration', href: '/dashboard/machines', icon: QrCode },
            ],
          },
          {
            title: 'STORE & SPARES',
            items: [
              {
                label: 'Mechanic Indents',
                href: '/dashboard/store-inbox',
                icon: PackageCheck,
                badge: pendingStoreCount > 0 ? pendingStoreCount : null,
                badgeColor: 'bg-rose-500 text-white animate-pulse',
              },
              {
                label: 'Stock Maintenance',
                href: '/dashboard/inventory',
                icon: Package,
                badge: lowStockCount > 0 ? lowStockCount : null,
                badgeColor: 'bg-amber-100 text-amber-800',
              },
            ],
          },
          {
            title: 'PEOPLE',
            items: [
              { label: 'Call Alert Reports', href: '/dashboard/call-reports', icon: PhoneCall },
              { label: 'Department KPI', href: '/dashboard/kpi', icon: Award },
              ...(isOverallCategoryAdmin(user)
                ? [{ label: 'Settings', href: '/dashboard/settings', icon: Settings }]
                : []),
            ],
          },
        ];
      }

      // Accounts team sees ONLY Approved Quotations — remove all other navbars
      if (
        !['ADMIN', 'ASSET_MANAGER', 'CEO', 'HEAD_MECHANIC_MANAGER'].includes(currentRole) &&
        isAccountsDepartment(user?.department, user?.role)
      ) {
        return [
          {
            items: [
              {
                label: 'Approved Quotations',
                href: '/dashboard/quotation-approvals',
                icon: FileCheck2,
              },
            ],
          },
        ];
      }

      // 2. Department Managers & Supervisors
      if (isDepartmentManagerRole(currentRole)) {
        return [
          {
            items: [
              { label: 'Supervisor Desk', href: '/dashboard', icon: TrendingUp },
              { label: 'Team Overview', href: '/dashboard/calendar', icon: LayoutGrid },
              {
                label: 'Process In-Charges',
                href: '/dashboard/mechanic-roster',
                icon: Activity,
                badge: activeInChargesCount > 0 ? activeInChargesCount : null,
                badgeColor: 'bg-indigo-100 text-indigo-700',
              },
              {
                label: 'PPM Scheduler',
                href: '/dashboard/ppm-scheduler',
                icon: CalendarCheck,
                badge: pendingPpmCount > 0 ? pendingPpmCount : null,
                badgeColor: 'bg-amber-100 text-amber-800',
              },
              {
                label: 'Quotation Approvals',
                href: '/dashboard/quotation-approvals',
                icon: FileCheck2,
              },
            ],
          },
          {
            title: 'EQUIPMENT & SPARES',
            items: [
              { label: 'Equipment Fleet', href: '/dashboard/asset-types', icon: Boxes },
              {
                label: 'Stock Maintenance',
                href: '/dashboard/inventory',
                icon: Package,
                badge: lowStockCount > 0 ? lowStockCount : null,
                badgeColor: 'bg-amber-100 text-amber-800',
              },
              { label: 'T&A', href: '/dashboard/history', icon: History },
              { label: 'Call Alert Reports', href: '/dashboard/call-reports', icon: PhoneCall },
            ],
          },
        ];
      }

      // 3. Floor & Department Staff (MECHANIC, SERVICE_MECHANIC, ELECTRICIAN, EDP, EDP_STAFF, STAFF)
      if (isDepartmentStaffRole(currentRole)) {
        return [
          {
            items: [
              { label: 'My Floor Overview', href: '/dashboard', icon: LayoutDashboard },
              {
                label: 'Pending Tasks',
                href: '/dashboard/calendar',
                icon: Clock,
                badge: pendingTicketsCount > 0 ? pendingTicketsCount : null,
                badgeColor: 'bg-rose-500 text-white',
              },
            ],
          },
          {
            title: 'FLOOR ACTIONS',
            items: [
              { label: 'Part Indents', href: '/dashboard/inventory', icon: Package },
              { label: 'T&A', href: '/dashboard/history', icon: History },
              { label: 'My Call Alerts', href: '/dashboard/call-reports', icon: PhoneCall },
            ],
          },
        ];
      }

      // 4. STORE_PERSON
      if (currentRole === 'STORE_PERSON') {
        return [
          {
            items: [
              { label: 'Store Overview', href: '/dashboard', icon: LayoutDashboard },
              {
                label: 'Issue Spare (Locations)',
                href: '/dashboard/store-issue',
                icon: ArrowRightLeft,
              },
              {
                label: 'Mechanic Indents',
                href: '/dashboard/store-inbox',
                icon: PackageCheck,
                badge: pendingStoreCount > 0 ? pendingStoreCount : null,
                badgeColor: 'bg-rose-500 text-white animate-pulse',
              },
              {
                label: 'Quotation Approvals',
                href: '/dashboard/quotation-approvals',
                icon: FileCheck2,
              },
            ],
          },
          {
            title: 'INVENTORY & CRIB',
            items: [
              {
                label: 'Stock Maintenance',
                href: '/dashboard/inventory',
                icon: Package,
                badge: lowStockCount > 0 ? lowStockCount : null,
                badgeColor: 'bg-amber-100 text-amber-800',
              },
              { label: 'Equipment Ledger', href: '/dashboard/asset-types', icon: Boxes },
              { label: 'T&A', href: '/dashboard/history', icon: History },
            ],
          },
        ];
      }

      // 5. CEO
      return [
        {
          items: [
            { label: 'Executive Overview', href: '/dashboard', icon: LayoutDashboard },
            { label: 'Quotation Approvals', href: '/dashboard/quotation-approvals', icon: FileCheck2 },
          ],
        },
        {
          title: 'PLANT AUDIT',
          items: [
            { label: 'Equipment Fleet', href: '/dashboard/asset-types', icon: Boxes },
            { label: 'T&A', href: '/dashboard/history', icon: History },
            { label: 'Call Alert Reports', href: '/dashboard/call-reports', icon: PhoneCall },
          ],
        },
      ];
    };

    const rawSections = buildSections();

    // 6. Department-Enabled Add-ons (departmentMenuGroups)
    const enabledDeptAddons = DEPARTMENT_MENU_GROUPS.filter((item) => {
      const deptKey = item.href;
      const isDeptEnabled = departmentNavigation[deptKey] === true || departmentNavigation[item.label] === true;
      const isUserAllowed = userNavigation[deptKey] !== false && userNavigation[item.label] !== false;
      return isDeptEnabled && isUserAllowed && canAccessRoute(currentRole, item.href, user?.department);
    });

    if (enabledDeptAddons.length > 0) {
      rawSections.push({
        title: 'DEPARTMENT',
        items: enabledDeptAddons,
      });
    }

    const isItemAllowed = (href: string, label: string) => {
      if (!canAccessRoute(currentRole, href, user?.department)) return false;
      if (departmentNavigation[href] === false || departmentNavigation[label] === false) return false;
      if (userNavigation[href] === false || userNavigation[label] === false) return false;
      return true;
    };

    return rawSections
      .map((sec) => ({
        ...sec,
        items: sec.items
          .filter((it) => isItemAllowed(it.href, it.label))
          .map((it) => ({
            ...it,
            href: it.href.startsWith('/dashboard') ? `/${companySlug}${it.href}` : it.href,
          })),
      }))
      .filter((sec) => sec.items.length > 0);
  }, [
    currentRole,
    companySlug,
    pendingTicketsCount,
    pendingPpmCount,
    activeInChargesCount,
    pendingStoreCount,
    lowStockCount,
    departmentNavigation,
    userNavigation,
    user,
  ]);

  const userInitial = useMemo(() => {
    if (user?.name) return user.name.charAt(0).toUpperCase();
    if (currentRole === 'CEO') return 'C';
    if (currentRole === 'EDP' || currentRole === 'EDP_STAFF' || currentRole === 'EDP_MANAGER') return 'E';
    if (currentRole === 'MANAGER') return 'M';
    if (currentRole === 'STAFF') return 'S';
    return 'A';
  }, [currentRole, user]);

  const userDisplayName = useMemo(() => {
    if (user?.name) return user.name;
    if (user?.username) return user.username;
    if (currentRole === 'ADMIN') return 'Administrator';
    if (currentRole === 'CEO') return 'Managing Director';
    return 'Staff User';
  }, [currentRole, user]);

  const userDisplayRole = useMemo(() => {
    if (currentRole === 'ADMIN' || currentRole === 'ASSET_MANAGER') {
      return isOverallCategoryAdmin(user)
        ? `Overall ${currentRole === 'ASSET_MANAGER' ? 'Asset Mgr' : 'Admin'}`
        : formatCategoryScopeLabel(user?.assignedCategories);
    }
    if (currentRole === 'HEAD_MECHANIC_MANAGER') return 'Head Mechanic Manager';
    if (currentRole === 'CEO') return 'Executive Director';
    if (currentRole === 'STORE_PERSON') return 'Store In-Charge';
    if (currentRole === 'SENIOR_MECHANIC') return 'Senior Mechanic';
    if (currentRole === 'SENIOR_ELECTRICIAN') return 'Senior Electrician';
    if (currentRole === 'SERVICE_MECHANIC') return 'Service Mechanic';
    if (currentRole === 'MECHANIC') return 'Line Mechanic';
    if (currentRole === 'ELECTRICIAN') return 'Plant Electrician';
    if (currentRole === 'EDP_MANAGER') return 'EDP Manager';
    if (currentRole === 'EDP' || currentRole === 'EDP_STAFF') return 'EDP Staff';
    if (currentRole === 'MANAGER') return `${user?.department || 'Department'} Manager`;
    if (currentRole === 'STAFF') return `${user?.department || 'Department'} Staff`;
    return currentRole?.toLowerCase().replace(/_/g, ' ') || 'Staff';
  }, [currentRole, user]);

  const isRouteActive = (itemHref: string) => {
    const cleanPath = pathname.replace(/^\/[^/]+(?=\/dashboard)/, '');
    const cleanItemHref = itemHref.replace(/^\/[^/]+(?=\/dashboard)/, '');
    if (cleanItemHref === '/dashboard') {
      return cleanPath === '/dashboard' || pathname === itemHref;
    }
    return cleanPath === cleanItemHref || cleanPath.startsWith(`${cleanItemHref}/`) || pathname === itemHref;
  };

  if (!user) return null;

  const sidebarContent = (
    <div className="workspace-sidebar flex flex-col h-full select-none border-r border-slate-800 bg-slate-900 text-slate-200">
      {/* Top Brand Header (GEAR TRACK) + Dynamic Greeting */}
      <div className="px-4 py-4 pt-[max(1rem,env(safe-area-inset-top))] md:pt-4 border-b border-slate-800 flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <Link href={`/${companySlug}/dashboard`} className="workspace-brand group flex items-center gap-2.5 min-w-0">
            <span className="bg-white/95 rounded-xl p-1 shadow-xs shrink-0 inline-flex items-center justify-center" aria-hidden="true">
              <GearTrackLogo size={26} />
            </span>
            <span className="text-base font-extrabold text-white tracking-tight truncate">
              GEAR TRACK
            </span>
          </Link>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={hideNav}
              className="hidden md:flex p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition cursor-pointer"
              title="Collapse Sidebar"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={closeMobileNav}
              aria-label="Close navigation"
              className="md:hidden p-2 text-slate-300 hover:text-white rounded-xl hover:bg-slate-800 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <p className="text-[11px] text-slate-400 font-medium truncate">
          {todayGreeting}
        </p>
      </div>

      {/* Categorized Navigation Links */}
      <nav className="flex-1 px-3 py-3 space-y-4 overflow-y-auto">
        {navSections.map((section, sIdx) => (
          <div key={section.title || `primary-${sIdx}`} className="space-y-0.5">
            {section.title && (
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 px-3 pt-2 pb-1">
                {section.title}
              </div>
            )}

            {section.items.map((item) => {
              const isActive = isRouteActive(item.href);
              const Icon = item.icon;

              return (
                <Link
                  key={item.label + item.href}
                  href={item.href}
                  onClick={closeMobileNav}
                  aria-current={isActive ? 'page' : undefined}
                  className={`sidebar-link flex items-center justify-between px-3 py-2.5 rounded-xl text-[13px] transition group cursor-pointer border ${
                    isActive
                      ? 'bg-emerald-600 text-white border-emerald-500 font-bold shadow-xs'
                      : 'text-slate-200 hover:text-white hover:bg-slate-800 font-medium border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 transition ${
                        isActive ? 'text-white' : 'text-slate-400 group-hover:text-white'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </div>

                  {item.badge !== null && item.badge !== undefined && (
                    <span
                      className={`px-2 py-0.5 text-[10px] font-mono tabular-nums rounded-full font-bold shrink-0 ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : item.badgeColor || 'bg-slate-800 text-slate-200'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Bottom Footer: User Avatar Initial, Username, Role Label, and Sign Out */}
      <div className="sidebar-profile p-3 border-t border-slate-800 bg-slate-900 pb-safe">
        <div className="flex items-center justify-between p-2 rounded-2xl bg-slate-800/80 border border-slate-700/80 shadow-2xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-emerald-600 text-white font-bold flex items-center justify-center text-xs shrink-0 uppercase">
              {userInitial}
            </div>

            <div className="min-w-0">
              <div className="text-xs font-bold text-white truncate leading-tight">
                {userDisplayName}
              </div>
              <div className="text-[10px] text-slate-400 font-medium capitalize truncate">
                {userDisplayRole}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="p-1.5 text-slate-300 hover:text-rose-400 rounded-lg hover:bg-slate-800 transition cursor-pointer shrink-0"
            title="Sign Out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  const collapsedSidebarContent = (
    <div className="workspace-sidebar flex flex-col h-full select-none border-r border-slate-800 bg-slate-900 text-slate-200 w-[72px] shrink-0 items-center py-3.5 px-2 justify-between">
      <div className="flex flex-col items-center gap-2.5 w-full">
        <Link
          href={`/${companySlug}/dashboard`}
          className="bg-white/95 rounded-xl p-1 shadow-xs inline-flex items-center justify-center"
          title="GEAR TRACK Overview"
        >
          <GearTrackLogo size={28} />
        </Link>

        <button
          type="button"
          onClick={showNav}
          className="p-2 text-slate-300 hover:text-white hover:bg-slate-800 rounded-xl transition cursor-pointer flex items-center justify-center"
          title="Expand Sidebar"
        >
          <PanelLeftOpen className="w-5 h-5" />
        </button>

        <div className="w-8 h-px bg-slate-800 mt-1" />
      </div>

      <div className="flex-1 w-full overflow-y-auto no-scrollbar py-2 flex flex-col items-center gap-1.5">
        {navSections.map((section, sIdx) => (
          <React.Fragment key={section.title || `c-${sIdx}`}>
            {sIdx > 0 && <div className="w-8 h-px bg-slate-800 my-1" />}
            {section.items.map((item) => {
              const Icon = item.icon;
              const isActive = isRouteActive(item.href);
              const hasBadge = Boolean(item.badge);

              return (
                <Link
                  key={item.href + item.label}
                  href={item.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative w-11 h-11 rounded-xl flex items-center justify-center transition cursor-pointer border ${
                    isActive
                      ? 'bg-emerald-600 border-emerald-500 text-white font-bold shadow-xs'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800 border-transparent'
                  }`}
                  title={item.label}
                >
                  <Icon className="w-5 h-5" />
                  {hasBadge && (
                    <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-slate-900" />
                  )}
                </Link>
              );
            })}
          </React.Fragment>
        ))}
      </div>

      <div className="w-full bg-slate-800/80 border border-slate-700/80 rounded-2xl p-1.5 flex flex-col items-center gap-2 mt-2">
        <div
          className="w-9 h-9 rounded-full bg-emerald-600 text-white font-bold flex items-center justify-center text-xs"
          title={`${userDisplayName} (${userDisplayRole})`}
        >
          {userInitial}
        </div>

        <button
          type="button"
          onClick={handleSignOut}
          className="p-1.5 text-slate-300 hover:text-rose-400 rounded-lg hover:bg-slate-800 transition cursor-pointer"
          title="Sign Out"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <>
      {isMobileOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs transition-opacity"
            onClick={closeMobileNav}
          />
          <div id="mobile-navigation" className="relative w-72 max-w-[85vw] h-full shadow-2xl z-10 bg-slate-900">
            {sidebarContent}
          </div>
        </div>
      )}

      <aside
        className={`hidden md:flex flex-col shrink-0 sticky top-0 h-screen bg-slate-900 z-30 transition-all duration-150 no-print ${
          isNavHidden ? 'w-[72px]' : 'w-64'
        }`}
      >
        {isNavHidden ? collapsedSidebarContent : sidebarContent}
      </aside>
    </>
  );
}
