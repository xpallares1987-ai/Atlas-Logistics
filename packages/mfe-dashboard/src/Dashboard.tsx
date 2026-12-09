// src/Dashboard.tsx
import { SpeedInsights } from "@vercel/speed-insights/react";
import { useTranslation } from "./i18n";

export default function Dashboard() {
  const { t } = useTranslation();

  return (
    <>
      <SpeedInsights />
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Active Shipments */}
          <div className="bg-[#16161A] border border-gray-800 rounded-xl p-6">
            <h3 className="text-sm font-semibold text-gray-300 mb-2">
              {t("activeShipmentsTitle")}
            </h3>
            <div>
              <div className="text-3xl font-bold">24</div>
              <p className="text-sm text-gray-500">
                {t("activeShipmentsDelta")}
              </p>
            </div>
          </div>
          {/* Pending Quotes */}
          <div className="bg-[#16161A] border border-gray-800 rounded-xl p-6">
            <h3 className="text-sm font-semibold text-gray-300 mb-2">
              {t("pendingQuotesTitle")}
            </h3>
            <div>
              <div className="text-3xl font-bold">8</div>
              <p className="text-sm text-gray-500">{t("pendingQuotesNote")}</p>
            </div>
          </div>
          {/* Exceptions */}
          <div className="bg-[#16161A] border border-gray-800 rounded-xl p-6">
            <h3 className="text-sm font-semibold text-gray-300 mb-2">
              {t("exceptionsTitle")}
            </h3>
            <div>
              <div className="text-3xl font-bold text-red-600">1</div>
              <p className="text-sm text-gray-500">{t("exceptionsSample")}</p>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
