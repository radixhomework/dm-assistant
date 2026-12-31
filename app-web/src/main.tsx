import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { RootLayout } from "./layout/RootLayout";
import { searchFlagTrue } from "./router/search-flag.js";
import { requireBootstrappedRoot } from "./router/root-guard.js";
import { SetupPage } from "./pages/SetupPage";
import { LoginPage } from "./pages/LoginPage";
import { LorePage } from "./pages/LorePage";
import { CampaignsPage } from "./pages/CampaignsPage";
import { CampaignViewPage } from "./pages/CampaignViewPage";
import { CalendarPage } from "./pages/CalendarPage";
import { HomePage } from "./pages/HomePage";
import { AdminPage } from "./pages/AdminPage";
import { SearchPage } from "./pages/SearchPage";
import { GapsPage } from "./pages/GapsPage";
import { AuditPage } from "./pages/AuditPage";
import { ReviewPage } from "./pages/ReviewPage";
import { AssetsPage } from "./pages/AssetsPage.js";
import { AttributionPage } from "./pages/AttributionPage";
import { AccountPage } from "./pages/AccountPage";
import {
  ChapterRecordPage,
  LoreRecordPage,
  SceneRecordPage,
} from "./pages/RecordEditPage";
import { queryClient } from "./query-client.js";
import { registerOfflineShell } from "./pwa.js";
import "./i18n";
import "./styles.css";

registerOfflineShell();

const rootRoute = createRootRoute({
  component: RootLayout,
  // The fresh-instance guard, and the way to /setup when the
  // application cannot say whether it is set up.
  beforeLoad: requireBootstrappedRoot,
});
const loreRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/lore",
  component: LorePage,
  validateSearch: (search: Record<string, unknown>) => ({
    new: searchFlagTrue(search, "new"),
    // The type the creation form opens on (the open record's, from a
    // record's creation shortcut); a non-string value is ignored.
    type: typeof search.type === "string" ? search.type : undefined,
  }),
});
const campaignsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/campaigns",
  component: CampaignsPage,
});
const loreRecordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/lore/$id",
  component: LoreRecordPage,
  validateSearch: (search: Record<string, unknown>) => ({
    edit: searchFlagTrue(search, "edit"),
  }),
});
const campaignViewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/campaigns/$id",
  component: CampaignViewPage,
  remountDeps: ({ params }) => params.id,
  validateSearch: (search: Record<string, unknown>) => ({
    edit: searchFlagTrue(search, "edit"),
  }),
});
const chapterRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/campaigns/$id/$chapterId",
  component: ChapterRecordPage,
  validateSearch: (search: Record<string, unknown>) => ({
    edit: searchFlagTrue(search, "edit"),
  }),
});
const sceneRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/campaigns/$id/$chapterId/$sceneId",
  component: SceneRecordPage,
  validateSearch: (search: Record<string, unknown>) => ({
    edit: searchFlagTrue(search, "edit"),
  }),
});
const calendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/calendar",
  component: CalendarPage,
});
const searchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/search",
  component: SearchPage,
  validateSearch: (search: Record<string, unknown>) => ({
    q: typeof search.q === "string" ? search.q : undefined,
    type: typeof search.type === "string" ? search.type : undefined,
    tag: typeof search.tag === "string" ? search.tag : undefined,
  }),
});
const assetsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/assets",
  component: AssetsPage,
});
const gapsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/gaps",
  component: GapsPage,
  validateSearch: (search: Record<string, unknown>) => ({
    type: typeof search.type === "string" ? search.type : undefined,
  }),
});
const auditRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/audit",
  component: AuditPage,
});
const reviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/review",
  component: ReviewPage,
});
const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: HomePage,
});
const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin",
  component: AdminPage,
});
const attributionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/attribution",
  component: AttributionPage,
});
const accountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/account",
  component: AccountPage,
});
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
});
const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/setup",
  component: SetupPage,
});
const router = createRouter({
  routeTree: rootRoute.addChildren([
    loreRoute,
    loreRecordRoute,
    campaignsRoute,
    campaignViewRoute,
    chapterRoute,
    sceneRoute,
    calendarRoute,
    searchRoute,
    assetsRoute,
    gapsRoute,
    auditRoute,
    reviewRoute,
    homeRoute,
    adminRoute,
    attributionRoute,
    accountRoute,
    loginRoute,
    setupRoute,
  ]),
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
