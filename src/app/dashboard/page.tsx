'use client';

import { textValue } from '@/lib/textValue';

import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useNav, toIstDateKey } from '@/context/NavContext';
import { useToast } from '@/context/ToastContext';
import type { Machine, RepairTicket, PPMSchedule, SparePart, PartRequisition, UserRole } from '@/types/cmms';
import { PlantOperationsDashboard } from '@/components/dashboard/PlantOperationsDashboard';
import { SeniorMechanicDashboard } from '@/components/dashboard/SeniorMechanicDashboard';
import { MechanicDeskDashboard } from '@/components/dashboard/MechanicDeskDashboard';
import { StoreDashboard } from '@/components/dashboard/StoreDashboard';
import { ExecutiveDashboard } from '@/components/dashboard/ExecutiveDashboard';
import { matchesUnit, isUserAdmin, getUserScopedUnit } from '@/lib/constants/units';
import {
  getUserAllowedCategories,
  isCategoryAllowedForUser,
  isRepairExplicitlyTargetedToUser,
  isRepairTargetedToOtherDepartment,
} from '@/lib/constants/departments';
import { isDepartmentManagerRole, isDepartmentStaffRole, normalizeRole } from '@/lib/constants/roles';

import {
  subscribeMachines,
  subscribeRepairs,
  subscribePPMSchedules,
  subscribeParts,
  subscribeRequisitions,
  apiFetch,
} from '@/lib/services/cmmsService';

export default function DashboardPage() {
  const { user, role, isLoading } = useAuth();
  const { selectedUnit, setSelectedUnit, ticketDate, refreshTick } = useNav();
  const { showToast } = useToast();

  // ─── API data state ──────────────────────────────────────────────────
  const [machines, setMachines] = useState<Machine[]>([]);
  const [repairs, setRepairs] = useState<RepairTicket[]>([]);
  const [ppmSchedules, setPpmSchedules] = useState<PPMSchedule[]>([]);
  const [parts, setParts] = useState<SparePart[]>([]);
  const [requisitions, setRequisitions] = useState<PartRequisition[]>([]);
  const [dataLoading] = useState(false);
  const [lastRefresh, setLastRefresh] = useState<Date>(new Date());

  useEffect(() => {
    if (user?.unit && !isUserAdmin(normalizeRole(user.role))) {
      setSelectedUnit(user.unit);
    }
  }, [user?.unit, user?.role, setSelectedUnit]);

  // ─── Immediate local reactive subscriptions ─────────────────────────
  useEffect(() => {
    const unsubMachines = subscribeMachines((data) => {
      if (Array.isArray(data)) setMachines(data);
    });
    const unsubRepairs = subscribeRepairs((data) => {
      if (Array.isArray(data)) setRepairs(data);
    });
    const unsubPpm = subscribePPMSchedules((data) => {
      if (Array.isArray(data)) setPpmSchedules(data);
    });
    const unsubParts = subscribeParts((data) => {
      if (Array.isArray(data)) setParts(data);
    });
    const unsubReqs = subscribeRequisitions((data) => {
      if (Array.isArray(data)) setRequisitions(data);
    });

    return () => {
      unsubMachines();
      unsubRepairs();
      unsubPpm();
      unsubParts();
      unsubReqs();
    };
  }, []);

  // ─── Fetch all data from MongoDB ─────────────────────────────────────
  const fetchAllData = async () => {
    try {
      const [machRes, repRes, ppmRes, partRes, reqRes] = await Promise.allSettled([
        apiFetch('/api/machines').then((r) => r.json()),
        apiFetch('/api/repairs').then((r) => r.json()),
        apiFetch('/api/ppm').then((r) => r.json()),
        apiFetch('/api/parts').then((r) => r.json()),
        apiFetch('/api/requisitions').then((r) => r.json()),
      ]);

      if (machRes.status === 'fulfilled' && Array.isArray(machRes.value?.data)) {
        setMachines(machRes.value.data);
      }
      if (repRes.status === 'fulfilled' && Array.isArray(repRes.value?.data)) {
        setRepairs(repRes.value.data);
      }
      if (ppmRes.status === 'fulfilled' && Array.isArray(ppmRes.value?.data)) {
        setPpmSchedules(ppmRes.value.data);
      }
      if (partRes.status === 'fulfilled' && Array.isArray(partRes.value?.data)) {
        setParts(partRes.value.data);
      }
      if (reqRes.status === 'fulfilled' && Array.isArray(reqRes.value?.data)) {
        setRequisitions(reqRes.value.data);
      }

      setLastRefresh(new Date());
    } catch {
      showToast('Failed to load dashboard data', 'error');
    }
  };

  useEffect(() => {
    if (!isLoading && user) fetchAllData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, user, refreshTick]);

  // Determine active dashboard view based on user's normalized role
  const activeRole: UserRole = normalizeRole(user?.role || role);
  const effectiveUnit = getUserScopedUnit(user, activeRole, selectedUnit);
  const todayIstKey = toIstDateKey(new Date());
  const adminDateKey = ticketDate || todayIstKey;

  // Scoped data by unit and category/department access
  const hasCategoryRestriction = getUserAllowedCategories(user) !== 'ALL';

  const scopedMachines = useMemo(() => {
    const unitList =
      !effectiveUnit || effectiveUnit === 'All Units'
        ? machines
        : machines.filter((m) => matchesUnit(m.unit, effectiveUnit));
    if (!hasCategoryRestriction) return unitList;
    return unitList.filter((m) => isCategoryAllowedForUser(user, m));
  }, [machines, effectiveUnit, hasCategoryRestriction, user]);

  const scopedRepairs = useMemo(() => {
    const machineIdSet = new Set(scopedMachines.map((m) => textValue((m.id || '')).toUpperCase()));
    const isDeptUser = isDepartmentManagerRole(activeRole) || isDepartmentStaffRole(activeRole);
    const unitFiltered =
      (!effectiveUnit || effectiveUnit === 'All Units') && !hasCategoryRestriction && !isDeptUser
        ? repairs
        : repairs.filter((r) => {
            if (isDeptUser && isRepairTargetedToOtherDepartment(r, user)) {
              return false;
            }
            const unitMatches =
              !effectiveUnit ||
              effectiveUnit === 'All Units' ||
              !r.unit ||
              matchesUnit(r.unit, effectiveUnit);
            if (isRepairExplicitlyTargetedToUser(r, user) && unitMatches) {
              return true;
            }
            if (r.machineId && machineIdSet.has(textValue((r.machineId || '')).toUpperCase())) return true;
            if (hasCategoryRestriction) {
              return isCategoryAllowedForUser(user, {
                category: r.assetCategory,
                type: r.machineType,
                id: r.machineId,
              });
            }
            return !r.machineId && unitMatches;
          });

    if (!ticketDate) return unitFiltered;
    return unitFiltered.filter((r) => {
      if (!r.reportedAt) return false;
      return toIstDateKey(r.reportedAt) === ticketDate;
    });
  }, [repairs, scopedMachines, effectiveUnit, ticketDate, hasCategoryRestriction, activeRole, user]);

  const scopedPpmSchedules = useMemo(() => {
    if ((!effectiveUnit || effectiveUnit === 'All Units') && !hasCategoryRestriction) return ppmSchedules;
    const machineIdSet = new Set(scopedMachines.map((m) => textValue((m.id || '')).toUpperCase()));
    return ppmSchedules.filter(
      (p) =>
        (p.machineId && machineIdSet.has(textValue((p.machineId || '')).toUpperCase())) ||
        (!hasCategoryRestriction && !p.machineId)
    );
  }, [ppmSchedules, scopedMachines, effectiveUnit, hasCategoryRestriction]);

  const scopedParts = useMemo(() => {
    // Spare parts are factory-wide inventory, categorized and mapped by machine type
    return parts;
  }, [parts]);

  const scopedRequisitions = useMemo(() => {
    if ((!effectiveUnit || effectiveUnit === 'All Units') && !hasCategoryRestriction) return requisitions;
    const machineIdSet = new Set(scopedMachines.map((m) => textValue((m.id || '')).toUpperCase()));
    return requisitions.filter(
      (r) =>
        (r.machineId && machineIdSet.has(textValue((r.machineId || '')).toUpperCase())) ||
        (!hasCategoryRestriction && !r.machineId)
    );
  }, [requisitions, scopedMachines, effectiveUnit, hasCategoryRestriction]);

  // Admin Dashboard is scoped to today's IST data (or selected ticketDate) only
  const adminRepairs = useMemo(() => {
    return scopedRepairs.filter((r) => {
      const reportedKey = r.reportedAt ? toIstDateKey(r.reportedAt) : '';
      const resolvedKey = r.resolvedAt ? toIstDateKey(r.resolvedAt) : '';
      return reportedKey === adminDateKey || resolvedKey === adminDateKey;
    });
  }, [scopedRepairs, adminDateKey]);

  const adminPpmSchedules = useMemo(() => {
    return scopedPpmSchedules.filter((p) => {
      const dueKey = p.nextDue ? toIstDateKey(p.nextDue) : '';
      const completedKey = p.completedAt ? toIstDateKey(p.completedAt) : '';
      return dueKey === adminDateKey || completedKey === adminDateKey;
    });
  }, [scopedPpmSchedules, adminDateKey]);

  const adminRequisitions = useMemo(() => {
    return scopedRequisitions.filter((r) => {
      const rawDate = r.createdAt || (r as { requestedAt?: string }).requestedAt || '';
      return rawDate ? toIstDateKey(rawDate) === adminDateKey : false;
    });
  }, [scopedRequisitions, adminDateKey]);

  return (
    <div className="space-y-4">
      {/* ─── DYNAMIC ROLE-BASED DASHBOARD RENDER ───────────────────────── */}
      {isDepartmentManagerRole(activeRole) ? (
        <SeniorMechanicDashboard
          machines={scopedMachines}
          repairs={scopedRepairs}
          ppmSchedules={scopedPpmSchedules}
          parts={scopedParts}
          requisitions={scopedRequisitions}
          lastRefresh={lastRefresh}
          onRefresh={fetchAllData}
          isLoading={dataLoading}
        />
      ) : isDepartmentStaffRole(activeRole) ? (
        <MechanicDeskDashboard
          machines={scopedMachines}
          repairs={scopedRepairs}
          ppmSchedules={scopedPpmSchedules}
          parts={scopedParts}
          requisitions={scopedRequisitions}
          lastRefresh={lastRefresh}
          onRefresh={fetchAllData}
          isLoading={dataLoading}
        />
      ) : activeRole === 'STORE_PERSON' ? (
        <StoreDashboard
          machines={scopedMachines}
          repairs={scopedRepairs}
          ppmSchedules={scopedPpmSchedules}
          parts={scopedParts}
          requisitions={scopedRequisitions}
          lastRefresh={lastRefresh}
          onRefresh={fetchAllData}
          isLoading={dataLoading}
        />
      ) : activeRole === 'CEO' ? (
        <ExecutiveDashboard
          machines={scopedMachines}
          repairs={scopedRepairs}
          ppmSchedules={scopedPpmSchedules}
          parts={scopedParts}
          requisitions={scopedRequisitions}
          onRefresh={fetchAllData}
        />
      ) : (
        <PlantOperationsDashboard
          machines={scopedMachines}
          repairs={adminRepairs}
          ppmSchedules={adminPpmSchedules}
          parts={scopedParts}
          requisitions={adminRequisitions}
          lastRefresh={lastRefresh}
          onRefresh={fetchAllData}
          isLoading={dataLoading}
        />
      )}
    </div>
  );
}
