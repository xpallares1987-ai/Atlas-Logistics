import { useState, useEffect } from "react";
import { Terminal, Trash2, ChevronDown, ChevronUp } from "lucide-react";
import { eventBus } from "../services/eventBus";
import { AppLog, TranslationSet } from "../types";

interface ConsoleLogsProps {
  t: TranslationSet;
}

export default function ConsoleLogs({ t }: ConsoleLogsProps) {
  const [logs, setLogs] = useState<AppLog[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [isVerbose, setIsVerbose] = useState(() => {
    return localStorage.getItem("console_verbose") === "true";
  });

  useEffect(() => {
    // Read cached initial events or subscribe
    const handleLogAdded = (newLog: AppLog) => {
      setLogs((old) => {
        if (old.some((log) => log.id === newLog.id)) {
          return old;
        }
        return [newLog, ...old].slice(0, 50); // Keep a solid window of 50 logs max
      });
    };

    const unsubscribe = eventBus.on("system_log", handleLogAdded);

    // Seed initial console welcoming log
    handleLogAdded({
      id: "seeded-001",
      timestamp: new Date().toISOString(),
      level: "info",
      message:
        "Diagnostics Monitor initialized. Ready to record XLS imports and db transactions.",
    });

    return () => {
      unsubscribe();
    };
  }, []);

  const handleClear = () => {
    setLogs([]);
    console.info(
      "%c[FreightDB] Console reports cleared by operator.",
      "color: #ff9900; font-weight: bold;",
    );
  };

  const handleToggleVerbose = () => {
    setIsVerbose((prev) => {
      const next = !prev;
      localStorage.setItem("console_verbose", String(next));
      eventBus.emit("system_log", {
        id: `verbose-${Date.now()}`,
        timestamp: new Date().toISOString(),
        level: next ? "success" : "warn",
        message: next
          ? "DEBUG: Verbose telemetry streams enabled."
          : "DEBUG: Verbose telemetry streams disabled.",
        details: next
          ? "Enhanced diagnostic logs will record background latency, cascading lane selectors state changes, and individual database writes."
          : "Background tracking levels set to basic events.",
      });
      return next;
    });
  };

  return (
    <div
      id="technical-console-logger"
      className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-lg font-mono"
    >
      {/* Header bar that can be clicked to toggle drawer */}
      <div
        id="console-header-bar"
        className="flex flex-col md:flex-row md:items-center justify-between p-4 bg-slate-950 px-5 gap-3 select-none"
      >
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          aria-expanded={isOpen}
          className="flex items-center gap-2.5 text-xs font-bold text-slate-300 cursor-pointer hover:text-white transition-colors text-left"
        >
          <Terminal className="h-4 w-4 text-cyan-400" />
          <span>{t.consoleTitle}</span>
          <span className="bg-slate-800 text-slate-400 text-[9px] px-2 py-0.5 rounded-full font-semibold">
            {logs.length} events
          </span>
        </button>

        <div className="flex flex-wrap items-center gap-2 md:gap-2.5">
          <button
            id="btn-toggle-verbose"
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleToggleVerbose();
            }}
            className={`px-2 py-1 text-[9px] font-sans font-semibold border rounded transition duration-150 flex items-center gap-1 active:scale-95 cursor-pointer ${
              isVerbose
                ? "text-emerald-300 bg-emerald-950/40 border-emerald-800/40"
                : "text-slate-450 bg-slate-900/40 border-slate-750"
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${isVerbose ? "bg-emerald-400 animate-pulse" : "bg-slate-500"}`}
            ></span>
            Verbose logging: {isVerbose ? "ON" : "OFF"}
          </button>

          <div className="h-4 w-px bg-slate-800 hidden md:block"></div>

          {isOpen && (
            <button
              id="btn-clear-console"
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleClear();
              }}
              className="p-1 text-[10px] text-slate-400 hover:text-white flex items-center gap-1.5 font-sans bg-slate-850 hover:bg-slate-800 border border-slate-750 transition rounded-md px-2 cursor-pointer"
              title={t.consoleClear}
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              <span>{t.consoleClear}</span>
            </button>
          )}

          <button
            type="button"
            aria-label={
              isOpen ? "Collapse console logs" : "Expand console logs"
            }
            aria-expanded={isOpen}
            className="text-slate-400 hover:text-white p-1 hover:bg-slate-850 rounded transition"
            onClick={(e) => {
              e.stopPropagation();
              setIsOpen(!isOpen);
            }}
          >
            {isOpen ? (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {isOpen && (
        <div
          id="console-output-container"
          className="p-4 max-h-[190px] overflow-y-auto space-y-2 text-[11px] bg-slate-950/80 border-t border-slate-900 leading-normal"
        >
          {logs.length === 0 ? (
            <p className="text-slate-500 italic text-center py-6">
              {t.consoleWarnNoData}
            </p>
          ) : (
            logs.map((log) => {
              let tagColor = "text-blue-400 bg-blue-500/10";
              let msgColor = "text-slate-300";

              if (log.level === "success") {
                tagColor = "text-emerald-400 bg-emerald-500/10";
              } else if (log.level === "warn") {
                tagColor = "text-amber-400 bg-amber-500/10";
              } else if (log.level === "error") {
                tagColor = "text-rose-400 bg-rose-500/10";
                msgColor = "text-rose-200";
              }

              return (
                <div
                  key={log.id}
                  className="flex items-start gap-2 border-b border-slate-900 pb-1.5 last:border-b-0 last:pb-0"
                >
                  <span className="text-slate-550 shrink-0 select-none font-sans text-[10px]">
                    [{new Date(log.timestamp).toLocaleTimeString()}]
                  </span>

                  <span
                    className={`px-1.5 py-0.25 rounded font-sans text-[9px] uppercase font-bold shrink-0 inline-block tracking-wider ${tagColor}`}
                  >
                    {log.level}
                  </span>

                  <span className={`${msgColor} break-all flex-1`}>
                    {log.message}
                    {log.details && (
                      <span className="block text-[10px] text-slate-500 bg-slate-900/40 px-1.5 py-0.5 rounded mt-1 overflow-x-auto select-all max-w-full">
                        {log.details}
                      </span>
                    )}
                  </span>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
