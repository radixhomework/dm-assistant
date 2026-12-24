import { useEffect, useState } from "react";
import {
  Outlet,
  Link,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  BookOpen,
  CalendarDays,
  FileQuestion,
  ScanSearch,
  LogOut,
  Menu,
  Images,
  Inbox,
  Search,
  Shield,
  Swords,
  User,
  X,
} from "lucide-react";
import { AppSidebar } from "../components/app-sidebar.js";
import { CampaignSidebar } from "../components/campaign-sidebar.js";
import { fetchBootstrapState, fetchMe, logout } from "../api/auth.js";
import { gapInventoryOptions } from "../api/gaps.js";
import { reviewCountOptions } from "../api/review.js";

const navItemClass = (active: boolean) =>
  `flex items-center gap-1.5 font-display text-xl px-3 py-1 rounded-md transition-colors duration-200 ${
    active
      ? "bg-accent text-background"
      : "text-background/75 hover:text-background"
  }`;

const iconNavClass = (active: boolean) =>
  `flex items-center rounded-md p-1.5 transition-colors duration-200 ${
    active
      ? "bg-accent text-background"
      : "text-background/75 hover:text-background"
  }`;

/** Marks the header link of the current route: assistive technology
 * reads it where the tan background only shows the eye. */
const currentOn = (active: boolean): "page" | undefined =>
  active ? "page" : undefined;

/** The sidebar a route shows. */
type SidebarMode =
  { kind: "lore" } | { kind: "campaign"; id: string } | { kind: "none" };
/** The shell pages: no sidebar, no section of the header highlighted. */
const SHELL_PAGES = new Set([
  "/",
  "/home",
  "/admin",
  "/account",
  "/campaigns",
  "/calendar",
  "/search",
  "/gaps",
  "/audit",
  "/review",
  "/assets",
  "/attribution",
]);

/**
 * The shell context of a route, resolved from the URL shape alone —
 * no record fetch needed: lore records live at /lore/<uuid> and
 * campaign records inside their /campaigns/<uuid>[/<chapter>[/<scene>]]
 * hierarchy; the shell pages (home, admin, account, lists, search,
 * inventory, assets, attribution) show no sidebar.
 */
function resolveShellContext(pathname: string) {
  const loreRecordMatch = /^\/lore\/([^/]+)$/.exec(pathname);
  const campaignPathMatch =
    /^\/campaigns\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?/.exec(pathname);
  let mode: SidebarMode = { kind: "lore" };
  if (SHELL_PAGES.has(pathname)) {
    mode = { kind: "none" };
  } else if (campaignPathMatch) {
    mode = { kind: "campaign", id: campaignPathMatch[1] };
  } else if (loreRecordMatch) {
    mode = { kind: "lore" };
  }
  const activeRecordId =
    loreRecordMatch?.[1] ??
    campaignPathMatch?.[3] ??
    campaignPathMatch?.[2] ??
    null;

  const loreActive = pathname === "/lore" || mode.kind === "lore";
  const campaignsActive = mode.kind === "campaign" || pathname === "/campaigns";
  return { mode, activeRecordId, loreActive, campaignsActive };
}

export function RootLayout() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isSetupOrLogin = pathname === "/setup" || pathname === "/login";
  // Narrow screens: the sidebar overlays as a drawer, dismissed on
  // toggle, backdrop tap or navigation.
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const me = useQuery({ queryKey: ["me"], queryFn: fetchMe, retry: false });
  const user = me.data;
  // The world name through a live subscription: the header re-renders as
  // soon as the ["bootstrap"] cache updates (a rename on /admin
  // invalidates it), where the previous getWorldName() cache read was a
  // one-shot snapshot.
  const bootstrap = useQuery({
    queryKey: ["bootstrap"],
    queryFn: fetchBootstrapState,
    retry: false,
  });
  const worldName = bootstrap.data?.worldName ?? null;

  // The pending gap count the header entry carries. The header stays
  // mounted across pages, so the count follows record writes through
  // explicit invalidation (see refreshGapInventory), not remounts.
  const gaps = useQuery({
    ...gapInventoryOptions,
    enabled: user !== undefined && !isSetupOrLogin,
  });
  // Keep the previous count out of the header while a refresh is pending
  // or after it fails. The inventory page reports errors and offers retry.
  const gapCount =
    gaps.fetchStatus !== "idle" || gaps.isError
      ? 0
      : (gaps.data?.markerCount ?? 0);
  // The review entry follows the same model, plus a focus refresh (its
  // query option): proposals arrive from a harness, outside the UI.
  const review = useQuery({
    ...reviewCountOptions,
    enabled: user !== undefined && !isSetupOrLogin,
  });
  const reviewCount =
    review.fetchStatus !== "idle" || review.isError
      ? 0
      : (review.data?.proposals ?? 0) + (review.data?.annotations ?? 0);
  const reviewEntryLabel =
    reviewCount > 0 ? t("review.count", { count: reviewCount }) : t("review.title");
  const gapEntryLabel =
    gapCount > 0 ? t("gaps.count", { count: gapCount }) : t("gaps.title");

  // Tab title: white-labeled with the world name; record pages override
  // with their own title (RecordEditPage). The record shapes mirror the
  // sidebar-mode resolution below.
  const recordTitleMatch =
    /^\/lore\/[^/]+$/.test(pathname) ||
    /^\/campaigns\/[^/]+(?:\/[^/]+){1,2}$/.test(pathname);
  useEffect(() => {
    if (!recordTitleMatch) {
      document.title = worldName ?? "DM Assistant";
    }
  }, [recordTitleMatch, me.data, worldName]);

  // Apply the account's UI language at load (null = instance default).
  useEffect(() => {
    const locale = me.data?.uiLocale;
    if (locale && i18n.language !== locale) {
      void i18n.changeLanguage(locale);
    }
  }, [me.data?.uiLocale, i18n]);

  async function onLogout() {
    await logout();
    void navigate({ to: "/login" });
  }

  // Navigation dismisses the narrow-screen drawer.
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  const { mode, activeRecordId, loreActive, campaignsActive } =
    resolveShellContext(pathname);

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      {isSetupOrLogin ? (
        <Outlet />
      ) : (
        <>
          <header className="shrink-0 border-b border-[#1e211c] bg-[#2e332b]">
            {/* The header spans the window (app-layout decision 1): the
             * world name at the left edge, the utilities at the right. */}
            <div className="flex w-full items-center gap-4 px-6 py-3">
              {user && mode.kind !== "none" && (
                <button
                  type="button"
                  aria-label={t("nav.sidebar")}
                  aria-expanded={sidebarOpen}
                  onClick={() => setSidebarOpen((open) => !open)}
                  className="rounded-md p-1.5 text-background/75 transition-colors duration-200 hover:bg-[#1e211c] hover:text-background md:hidden wide:hidden"
                >
                  <Menu className="size-5" aria-hidden />
                </button>
              )}
              <Link
                to="/"
                className="font-display text-2xl font-semibold text-background"
              >
                {worldName ?? t("app.title")}
              </Link>
              <nav className="ml-4 flex items-center gap-2">
                <Link
                  to="/lore"
                  aria-current={currentOn(loreActive)}
                  className={navItemClass(loreActive)}
                >
                  <BookOpen className="size-4" aria-hidden />
                  {t("nav.lore")}
                </Link>
                <Link
                  to="/calendar"
                  aria-current={currentOn(pathname === "/calendar")}
                  className={navItemClass(pathname === "/calendar")}
                >
                  <CalendarDays className="size-4" aria-hidden />
                  {t("nav.calendar")}
                </Link>
                <Link
                  to="/campaigns"
                  aria-current={currentOn(campaignsActive)}
                  className={navItemClass(campaignsActive)}
                >
                  <Swords className="size-4" aria-hidden />
                  {t("nav.campaigns")}
                </Link>
                {user?.role === "admin" && (
                  <Link
                    to="/admin"
                    aria-current={currentOn(pathname === "/admin")}
                    className={navItemClass(pathname === "/admin")}
                  >
                    <Shield className="size-4" aria-hidden />
                    {t("nav.admin")}
                  </Link>
                )}
              </nav>
              {user && (
                <div className="ml-auto flex items-center gap-1.5">
                  {/* The gap inventory stays one click away from every page,
                   * campaigns included; the count shows only when something
                   * is pending, so a clean world keeps a quiet header. */}
                  <Link
                    to="/gaps"
                    aria-label={gapEntryLabel}
                    title={gapEntryLabel}
                    aria-current={currentOn(pathname === "/gaps")}
                    className={iconNavClass(pathname === "/gaps")}
                  >
                    <FileQuestion className="size-5" aria-hidden />
                    {gapCount > 0 && (
                      <span
                        aria-hidden
                        className="rounded-full bg-accent px-1.5 text-xs font-semibold leading-4 text-background tabular-nums"
                      >
                        {gapCount}
                      </span>
                    )}
                  </Link>
                  {/* The coherence audit: one click from every page, next
                   * to the gap inventory it completes (report-only). */}
                  <Link
                    to="/audit"
                    aria-label={t("audit.title")}
                    title={t("audit.title")}
                    aria-current={currentOn(pathname === "/audit")}
                    className={iconNavClass(pathname === "/audit")}
                  >
                    <ScanSearch className="size-5" aria-hidden />
                  </Link>
                  {/* The review: the proposals awaiting decision and the
                   * unresolved annotations, one click from every page. */}
                  <Link
                    to="/review"
                    aria-label={reviewEntryLabel}
                    title={reviewEntryLabel}
                    aria-current={currentOn(pathname === "/review")}
                    className={iconNavClass(pathname === "/review")}
                  >
                    <Inbox className="size-5" aria-hidden />
                    {reviewCount > 0 && (
                      <span
                        aria-hidden
                        className="rounded-full bg-accent px-1.5 text-xs font-semibold leading-4 text-background tabular-nums"
                      >
                        {reviewCount}
                      </span>
                    )}
                  </Link>
                  <Link
                    to="/assets"
                    aria-label={t("nav.assets")}
                    title={t("nav.assets")}
                    aria-current={currentOn(pathname === "/assets")}
                    className={iconNavClass(pathname === "/assets")}
                  >
                    <Images className="size-5" aria-hidden />
                  </Link>
                  <Link
                    to="/search"
                    aria-label={t("nav.search")}
                    title={t("nav.search")}
                    aria-current={currentOn(pathname === "/search")}
                    className={iconNavClass(pathname === "/search")}
                  >
                    <Search className="size-5" aria-hidden />
                  </Link>
                  <Link
                    to="/account"
                    aria-label={t("account.title")}
                    title={t("account.title")}
                    aria-current={currentOn(pathname === "/account")}
                    className={iconNavClass(pathname === "/account")}
                  >
                    <User className="size-5" aria-hidden />
                  </Link>
                  <button
                    type="button"
                    onClick={() => void onLogout()}
                    aria-label={t("nav.logout")}
                    title={t("nav.logout")}
                    className={iconNavClass(false)}
                  >
                    <LogOut className="size-5" aria-hidden />
                  </button>
                </div>
              )}
            </div>
          </header>
          {/* Below wide (1280 px) the sidebar and the content span the
           * window, 20 % / 80 % (the main takes what the sidebar
           * leaves); from wide the sidebar is pinned against the left
           * edge, out of the flow, and the 1000 px content is centred in
           * the window (app-layout decision 3). Without a sidebar the
           * row is the centred 1000 px block until wide lifts its cap. */}
          <div
            className={`relative mx-auto flex w-full min-h-0 flex-1 items-stretch wide:max-w-none wide:justify-center ${
              mode.kind === "none" ? "max-w-[1000px]" : ""
            }`}
          >
            {mode.kind !== "none" && (
              <aside
                className={`${
                  sidebarOpen
                    ? "fixed inset-y-0 left-0 z-50 flex w-72 flex-col overflow-y-auto bg-surface shadow-xl"
                    : "hidden"
                } md:static md:z-auto md:flex md:min-h-0 md:w-[20%] md:shrink-0 md:flex-col md:overflow-hidden md:border-r md:border-border wide:absolute wide:flex wide:inset-y-0 wide:left-0 wide:w-[280px]`}
              >
                <div className="flex items-center justify-end px-2 pt-3 md:hidden">
                  <button
                    type="button"
                    aria-label={t("common.close")}
                    onClick={() => setSidebarOpen(false)}
                    className="rounded-md p-1.5 text-muted transition-colors duration-200 hover:bg-surface hover:text-ink"
                  >
                    <X className="size-5" aria-hidden />
                  </button>
                </div>
                <div className="pane-scroll min-h-0 flex-1 overflow-y-auto px-1 pb-4">
                  {mode.kind === "lore" ? (
                    <AppSidebar />
                  ) : (
                    <CampaignSidebar
                      campaignId={mode.id}
                      // The campaign view highlights the campaign header;
                      // chapter/scene pages highlight their own entry.
                      activeId={activeRecordId ?? mode.id}
                    />
                  )}
                </div>
              </aside>
            )}
            {sidebarOpen && (
              <div
                aria-hidden
                onClick={() => setSidebarOpen(false)}
                className="fixed inset-0 z-40 bg-black/40 md:hidden wide:hidden"
              />
            )}
            {/* The scroll pane carries no padding: a padded scroll
             * container would let content show through the strip above a
             * sticky header (sticky pins below the top padding). Pages
             * pad themselves through this wrapper instead. */}
            {/* From `wide` the content is centred in the window, but a
             * page with a sidebar never lets it go under the pinned one:
             * its left margin is the wider of the sidebar and the
             * centring margin. */}
            <main
              className={`pane-scroll min-h-0 min-w-0 flex-1 overflow-y-auto wide:w-full wide:max-w-[1000px] wide:shrink-0 ${
                mode.kind === "none"
                  ? ""
                  : "wide:ml-[max(280px,calc((100%_-_1000px)_/_2))] wide:mr-auto"
              }`}
            >
              <div className="px-6 py-8">
                <Outlet />
              </div>
            </main>
          </div>
        </>
      )}
    </div>
  );
}
