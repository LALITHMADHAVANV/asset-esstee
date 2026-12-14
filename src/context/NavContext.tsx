'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

export function toIstDateKey(input: string | Date): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

interface NavContextType {
  isNavHidden: boolean;
  toggleNav: () => void;
  hideNav: () => void;
  showNav: () => void;
  isMobileOpen: boolean;
  setIsMobileOpen: (open: boolean) => void;
  openMobileNav: () => void;
  closeMobileNav: () => void;
  selectedUnit: string;
  setSelectedUnit: (unit: string) => void;
  ticketDate: string;
  setTicketDate: (date: string) => void;
  refreshTick: number;
  triggerRefresh: () => void;
}

const NavContext = createContext<NavContextType>({
  isNavHidden: false,
  toggleNav: () => {},
  hideNav: () => {},
  showNav: () => {},
  isMobileOpen: false,
  setIsMobileOpen: () => {},
  openMobileNav: () => {},
  closeMobileNav: () => {},
  selectedUnit: 'All Units',
  setSelectedUnit: () => {},
  ticketDate: '',
  setTicketDate: () => {},
  refreshTick: 0,
  triggerRefresh: () => {},
});

export function NavProvider({ children }: { children: React.ReactNode }) {
  const [isNavHidden, setIsNavHidden] = useState<boolean>(false);
  const [isMobileOpen, setIsMobileOpen] = useState<boolean>(false);
  const [selectedUnit, setSelectedUnit] = useState<string>('All Units');
  const [ticketDate, setTicketDate] = useState<string>('');
  const [refreshTick, setRefreshTick] = useState<number>(0);

  // Keep navbar open and clear any old collapsed state
  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        localStorage.removeItem('textech_nav_hidden');
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const toggleNav = useCallback(() => {
    setIsNavHidden((prev) => !prev);
  }, []);

  const hideNav = useCallback(() => {
    setIsNavHidden(true);
  }, []);

  const showNav = useCallback(() => {
    setIsNavHidden(false);
  }, []);

  const openMobileNav = useCallback(() => setIsMobileOpen(true), []);
  const closeMobileNav = useCallback(() => setIsMobileOpen(false), []);
  const triggerRefresh = useCallback(() => setRefreshTick((n) => n + 1), []);

  return (
    <NavContext.Provider
      value={{
        isNavHidden,
        toggleNav,
        hideNav,
        showNav,
        isMobileOpen,
        setIsMobileOpen,
        openMobileNav,
        closeMobileNav,
        selectedUnit,
        setSelectedUnit,
        ticketDate,
        setTicketDate,
        refreshTick,
        triggerRefresh,
      }}
    >
      {children}
    </NavContext.Provider>
  );
}

export function useNav(): NavContextType {
  return useContext(NavContext);
}
