import {
  BarChart3,
  Bell,
  Building2,
  CheckSquare,
  ChevronDown,
  Kanban,
  LayoutDashboard,
  LogOut,
  Menu,
  ScrollText,
  Search,
  User,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { apiRequest } from '../lib/api';
import { formatISTTime, getInitials } from '../lib/format';
import type { RouteView, SearchResultItem, TaskRecord, UserRecord } from '../types/crm';
import { RoleLabel } from './StatusBadge';

interface AppShellProps {
  user: UserRecord;
  activeView: RouteView;
  onNavigate: (view: RouteView, entityId?: string) => void;
  onSignOut: () => void;
  children: ReactNode;
  refreshSignal: number;
}

interface NavItem {
  id: RouteView;
  label: string;
  icon: typeof LayoutDashboard;
  roles?: UserRecord['role'][];
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'leads', label: 'Leads', icon: Users },
  { id: 'deals', label: 'Deals', icon: Kanban },
  { id: 'contacts', label: 'Contacts', icon: User },
  { id: 'companies', label: 'Companies', icon: Building2 },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'reports-settings', label: 'Reports & Settings', icon: BarChart3 },
  { id: 'api-webhooks', label: 'API & Webhooks', icon: Webhook },
  { id: 'api-logs', label: 'API Logs', icon: ScrollText },
];

export function AppShell({
  user,
  activeView,
  onNavigate,
  onSignOut,
  children,
  refreshSignal,
}: AppShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [todayTasks, setTodayTasks] = useState<TaskRecord[]>([]);
  const [notifRead, setNotifRead] = useState(false);

  const searchRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);

  const visibleNav = NAV_ITEMS.filter(
    (item) => !item.roles || item.roles.includes(user.role)
  );

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ tasksDueToday: TaskRecord[] }>('/api/dashboard')
      .then((res) => {
        if (!cancelled) {
          setTodayTasks((res.tasksDueToday || []).filter((t) => t.status === 'open'));
        }
      })
      .catch(() => {
        // Ignore transient badge error
      });
    return () => {
      cancelled = true;
    };
  }, [refreshSignal]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(() => {
      apiRequest<{ results: SearchResultItem[] }>(
        `/api/search?q=${encodeURIComponent(trimmed)}`
      )
        .then((res) => {
          setSearchResults(res.results || []);
          setSearchOpen(true);
        })
        .catch(() => {
          setSearchResults([]);
        });
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchRef.current && !searchRef.current.contains(target)) {
        setSearchOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(target)) {
        setUserMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setNotifOpen(false);
        setUserMenuOpen(false);
        setSidebarOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  function handleSearchSelect(item: SearchResultItem) {
    setSearchOpen(false);
    setSearchQuery('');
    if (item.type === 'Contact') onNavigate('contact-detail', item.id);
    else if (item.type === 'Lead') onNavigate('leads');
    else if (item.type === 'Deal') onNavigate('deals');
    else if (item.type === 'Company') onNavigate('companies');
  }

  const sidebarContent = (
    <aside className="w-60 shrink-0 h-full overflow-y-auto bg-light-surface-container-low border-r border-light-outline-variant flex flex-col justify-between">
      <div className="flex flex-col gap-6 p-4">
        <div className="flex items-center justify-between gap-2 px-2 py-1">
          <button
            type="button"
            onClick={() => {
              onNavigate('dashboard');
              setSidebarOpen(false);
            }}
            className="flex items-center gap-2.5 rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary whitespace-nowrap"
          >
            <span className="w-8 h-8 rounded-[8px] bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4" aria-hidden="true" />
            </span>
            <span className="font-headline text-[16px] leading-[24px] font-semibold text-light-on-surface">
              Meridian CRM
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
            className="lg:hidden w-8 h-8 rounded-[8px] flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav aria-label="Main navigation" className="flex flex-col gap-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const isActive =
              activeView === item.id ||
              (item.id === 'contacts' && activeView === 'contact-detail');
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => {
                  onNavigate(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-[8px] font-body text-[14px] leading-[20px] font-semibold transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-light-secondary-container text-light-on-secondary-container'
                    : 'text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-light-outline-variant flex flex-col gap-3">
        <div className="px-2 flex items-center justify-between gap-2 text-[12px] text-light-on-surface-variant">
          <span>INR · IST</span>
          <span className="font-mono text-[11px]">{user.role}</span>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-[8px] font-body text-[13px] font-semibold text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface transition-colors whitespace-nowrap"
        >
          <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Sign Out</span>
        </button>
      </div>
    </aside>
  );

  return (
    <div className="min-h-screen flex bg-light-background text-light-on-surface">
      {/* Desktop Sidebar */}
      <div className="hidden lg:block shrink-0 sticky top-0 h-screen">{sidebarContent}</div>

      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-light-on-surface/40 lg:hidden flex"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSidebarOpen(false);
          }}
        >
          <div className="h-full max-w-[85vw]">{sidebarContent}</div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="h-16 bg-light-surface border-b border-light-outline-variant px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden w-9 h-9 rounded-[8px] flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div ref={searchRef} className="relative w-full max-w-xs sm:w-80">
              <label className="relative flex items-center w-full">
                <span className="sr-only">Global search</span>
                <Search
                  className="w-4 h-4 text-light-on-surface-variant absolute left-3 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  autoComplete="off"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => {
                    if (searchQuery.trim()) setSearchOpen(true);
                  }}
                  placeholder="Search leads, deals, contacts..."
                  className="w-full pl-9 pr-3 py-2 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant font-body text-[14px] text-light-on-surface placeholder:text-light-on-surface-variant focus:bg-light-surface focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
                />
              </label>

              {searchOpen && searchQuery.trim() && (
                <div className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-1.5 sm:w-96 bg-light-surface border border-light-outline-variant rounded-md shadow-md z-50 divide-y divide-light-outline-variant overflow-hidden max-h-[70vh] overflow-y-auto">
                  {searchResults.length === 0 ? (
                    <div className="px-4 py-3 font-body text-[13px] text-light-on-surface-variant">
                      No matches for &ldquo;{searchQuery.trim()}&rdquo;
                    </div>
                  ) : (
                    searchResults.map((m) => (
                      <button
                        key={`${m.type}-${m.id}`}
                        type="button"
                        onClick={() => handleSearchSelect(m)}
                        className="w-full text-left flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-light-surface-container-low transition-colors"
                      >
                        <span className="flex flex-col min-w-0">
                          <span className="font-body text-[13px] font-semibold text-light-on-surface truncate">
                            {m.title}
                          </span>
                          <span className="font-body text-[12px] text-light-on-surface-variant truncate">
                            {m.sub}
                          </span>
                        </span>
                        <span className="font-body text-[12px] text-light-on-surface-variant shrink-0">
                          {m.type}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Notifications */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                aria-label="Tasks due today"
                aria-expanded={notifOpen}
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setUserMenuOpen(false);
                }}
                className="inline-flex items-center justify-center w-9 h-9 rounded-[8px] text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors relative"
              >
                <Bell className="w-4 h-4" aria-hidden="true" />
                {todayTasks.length > 0 && !notifRead && (
                  <span className="w-2 h-2 rounded-full bg-light-primary absolute top-1.5 right-1.5" />
                )}
              </button>

              {notifOpen && (
                <div className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-1.5 sm:w-80 bg-light-surface border border-light-outline-variant rounded-md shadow-md z-50 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-light-outline-variant flex items-center justify-between">
                    <span className="font-headline text-[14px] font-semibold text-light-on-surface">
                      Due Today (IST)
                    </span>
                    {todayTasks.length > 0 && !notifRead && (
                      <button
                        type="button"
                        onClick={() => setNotifRead(true)}
                        className="font-body text-[12px] font-semibold text-light-primary hover:underline"
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                  {todayTasks.length === 0 ? (
                    <div className="px-4 py-5 text-center font-body text-[13px] text-light-on-surface-variant">
                      No open tasks due today.
                    </div>
                  ) : (
                    <div className="divide-y divide-light-outline-variant max-h-72 overflow-y-auto">
                      {todayTasks.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            onNavigate('tasks');
                          }}
                          className="w-full text-left block px-4 py-3 hover:bg-light-surface-container-low transition-colors"
                        >
                          <span className="font-body text-[13px] font-semibold text-light-on-surface block truncate">
                            {t.title}
                          </span>
                          <span className="font-body text-[12px] text-light-on-surface-variant">
                            {t.relatedLabel ? `${t.relatedLabel} · ` : ''}
                            {formatISTTime(t.dueAt)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* User Menu */}
            <div ref={userMenuRef} className="relative">
              <button
                type="button"
                aria-expanded={userMenuOpen}
                onClick={() => {
                  setUserMenuOpen((v) => !v);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-2.5 pl-2 pr-2.5 py-1.5 rounded-[8px] hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors whitespace-nowrap"
              >
                <span className="w-8 h-8 rounded-full bg-light-primary text-light-on-primary font-headline text-[12px] font-semibold flex items-center justify-center shrink-0">
                  {getInitials(user.name)}
                </span>
                <span className="hidden sm:flex flex-col items-start text-left leading-tight">
                  <span className="font-body text-[13px] font-semibold text-light-on-surface max-w-[140px] truncate">
                    {user.name}
                  </span>
                  <span className="font-body text-[12px] text-light-on-surface-variant">
                    {user.role}
                  </span>
                </span>
                <ChevronDown
                  className="w-4 h-4 text-light-on-surface-variant shrink-0 hidden sm:block"
                  aria-hidden="true"
                />
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-60 bg-light-surface border border-light-outline-variant rounded-md shadow-md z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-light-outline-variant flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-body text-[13px] font-semibold text-light-on-surface truncate">
                        {user.name}
                      </span>
                      <RoleLabel role={user.role} />
                    </div>
                    <span className="font-body text-[12px] text-light-on-surface-variant truncate">
                      {user.email}
                    </span>
                  </div>
                  <div className="py-1">
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        onNavigate('dashboard');
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2 font-body text-[13px] text-light-on-surface hover:bg-light-surface-container-low"
                    >
                      <LayoutDashboard className="w-4 h-4 text-light-on-surface-variant" />
                      <span>My Pipeline</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        onNavigate('reports-settings');
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2 font-body text-[13px] text-light-on-surface hover:bg-light-surface-container-low"
                    >
                      <BarChart3 className="w-4 h-4 text-light-on-surface-variant" />
                      <span>Reports &amp; Settings</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        onNavigate('api-webhooks');
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2 font-body text-[13px] text-light-on-surface hover:bg-light-surface-container-low"
                    >
                      <Webhook className="w-4 h-4 text-light-on-surface-variant" />
                      <span>API &amp; Webhooks</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        onNavigate('api-logs');
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2 font-body text-[13px] text-light-on-surface hover:bg-light-surface-container-low"
                    >
                      <ScrollText className="w-4 h-4 text-light-on-surface-variant" />
                      <span>API Logs</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        onSignOut();
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2 font-body text-[13px] text-light-error hover:bg-light-error-container/50"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Workspace */}
        <main className="flex-1 p-4 sm:p-6 flex flex-col gap-6 min-w-0 max-w-[1440px] w-full">
          {children}
        </main>
      </div>
    </div>
  );
}
