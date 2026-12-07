import { useTranslation } from "react-i18next";
import { AssetManagerBody } from "../components/assets-manager.js";

/**
 * The standalone asset manager (asset-folders capability): the shared
 * surface without a choosing action — the page organizes the library
 * (folders, moves, uploads, deletions) and saves immediately, without
 * any record edit form involved.
 */
export function AssetsPage() {
  const { t } = useTranslation();
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8">
      <h1 className="font-display text-2xl text-ink">{t("assets.manager.title")}</h1>
      <p className="mt-1 text-sm text-muted">{t("assets.page.intro")}</p>
      <div className="mt-6 rounded-lg border border-border bg-surface p-4">
        <AssetManagerBody />
      </div>
    </main>
  );
}
