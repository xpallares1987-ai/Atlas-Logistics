import React, { useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Ship, MapPin } from "lucide-react";
import { Input, Button } from "@atlas/ui";

interface TrackingEvent {
  id: string;
  status?: string;
  description?: string;
  location?: string;
  timestamp?: string;
  milestoneDate?: string;
  [key: string]: unknown;
}

interface TrackingData {
  referenceNumber: string;
  status: string;
  origin?: string;
  destination?: string;
  events: TrackingEvent[];
  [key: string]: unknown;
}

export default function PublicTracking() {
  const { referenceNumber } = useParams();
  const navigate = useNavigate();
  const [searchRef, setSearchRef] = useState(referenceNumber || "");
  const [trackingData, setTrackingData] = useState<TrackingData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const fetchTracking = async (ref: string) => {
    if (!ref) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `${import.meta.env.VITE_API_URL || ""}/api/tracking/${ref}`,
      );
      if (!res.ok) {
        if (res.status === 404)
          throw new Error(
            "Shipment not found. Please check your reference number.",
          );
        throw new Error("Error fetching tracking data.");
      }
      const data = await res.json();
      setTrackingData(data);
      if (ref !== referenceNumber) {
        navigate(`/track/${ref}`);
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Error fetching tracking data.",
      );
      setTrackingData(null);
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => {
    if (referenceNumber) {
      fetchTracking(referenceNumber);
    }
  }, [referenceNumber]);

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col items-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl w-full space-y-8">
        <div>
          <h2 className="mt-6 text-center text-3xl font-extrabold text-slate-900">
            Atlas Track & Trace
          </h2>
          <p className="mt-2 text-center text-sm text-slate-700">
            Public Tracking Portal for Atlas Logistics
          </p>
        </div>

        <form
          className="mt-8 space-y-6"
          onSubmit={(e) => {
            e.preventDefault();
            fetchTracking(searchRef);
          }}
        >
          <div className="flex gap-2">
            <Input
              type="text"
              required
              aria-label="Shipment reference number"
              placeholder="Enter Reference Number (e.g. BKG-123456)"
              value={searchRef}
              onChange={(e) => setSearchRef(e.target.value)}
            />
            <Button type="submit">{loading ? "Searching..." : "Track"}</Button>
          </div>
        </form>

        {error && (
          <div
            className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded relative"
            role="alert"
          >
            <span className="block sm:inline">{error}</span>
          </div>
        )}

        {trackingData && (
          <div className="bg-white shadow overflow-hidden sm:rounded-lg">
            <div className="px-4 py-5 sm:px-6 flex justify-between items-center">
              <div>
                <h3 className="text-lg leading-6 font-medium text-slate-900">
                  Tracking Details
                </h3>
                <p className="mt-1 max-w-2xl text-sm text-slate-600">
                  Reference:{" "}
                  <span className="font-semibold text-slate-900">
                    {trackingData.referenceNumber}
                  </span>
                </p>
              </div>
              <div>
                <span
                  className={`px-3 py-1 inline-flex text-sm leading-5 font-semibold rounded-full ${
                    trackingData.status === "DELIVERED"
                      ? "bg-green-100 text-green-800"
                      : trackingData.status === "DRAFT"
                        ? "bg-slate-200 text-slate-900"
                        : "bg-blue-100 text-blue-800"
                  }`}
                >
                  {trackingData.status}
                </span>
              </div>
            </div>

            {/* Visual Animated Map */}
            <div className="bg-slate-900 px-6 py-12 relative overflow-hidden flex flex-col items-center justify-center border-y border-slate-800">
              <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/stardust.png')] opacity-20"></div>

              <div className="w-full max-w-lg relative h-32 flex items-center">
                {/* Ports */}
                <div className="absolute left-0 top-1/2 -translate-y-1/2 flex flex-col items-center z-10">
                  <MapPin className="text-rose-500 w-8 h-8 mb-2" />
                  <span className="text-white font-bold text-sm">
                    {trackingData.origin || "Origin"}
                  </span>
                </div>

                <div className="absolute right-0 top-1/2 -translate-y-1/2 flex flex-col items-center z-10">
                  <MapPin className="text-emerald-500 w-8 h-8 mb-2" />
                  <span className="text-white font-bold text-sm">
                    {trackingData.destination || "Destination"}
                  </span>
                </div>

                {/* Dashed route line */}
                <div className="absolute left-10 right-10 top-1/2 border-t-2 border-dashed border-slate-600"></div>

                {/* Animated Ship */}
                <div
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 transition-all duration-1000 ease-in-out z-20"
                  style={{
                    left: `${trackingData.status === "DELIVERED" ? 90 : trackingData.status === "IN_TRANSIT" ? 50 : 10}%`,
                  }}
                >
                  <div className="bg-indigo-500 p-2 rounded-full shadow-[0_0_15px_rgba(99,102,241,0.6)] relative">
                    <Ship className="text-white w-6 h-6" />
                    {/* Ripple effect */}
                    <div className="absolute inset-0 border-2 border-indigo-400 rounded-full animate-ping opacity-50"></div>
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t border-gray-200 px-4 py-5 sm:p-0">
              <dl className="sm:divide-y sm:divide-gray-200">
                <div className="py-4 sm:py-5 sm:grid sm:grid-cols-3 sm:gap-4 sm:px-6">
                  <dt className="text-sm font-medium text-slate-700">
                    Timeline
                  </dt>
                  <dd className="mt-1 text-sm text-slate-900 sm:mt-0 sm:col-span-2">
                    <ul className="space-y-4">
                      {trackingData.events.map((event, idx: number) => (
                        <li key={event.id} className="relative">
                          {idx !== trackingData.events.length - 1 && (
                            <span
                              className="absolute top-4 left-4 -ml-px h-full w-0.5 bg-gray-200"
                              aria-hidden="true"
                            ></span>
                          )}
                          <div className="relative flex items-start space-x-3">
                            <div className="relative">
                              <span className="h-8 w-8 rounded-full bg-blue-500 flex items-center justify-center ring-8 ring-white">
                                <svg
                                  className="h-5 w-5 text-white"
                                  fill="none"
                                  viewBox="0 0 24 24"
                                  stroke="currentColor"
                                >
                                  <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth="2"
                                    d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                                  />
                                </svg>
                              </span>
                            </div>
                            <div className="min-w-0 flex-1 pt-1.5 flex justify-between space-x-4">
                              <div>
                                <p className="text-sm text-slate-700">
                                  {event.description}
                                </p>
                              </div>
                              <div className="text-right text-sm whitespace-nowrap text-slate-700">
                                <time
                                  dateTime={
                                    event.milestoneDate || event.timestamp || ""
                                  }
                                >
                                  {new Date(
                                    event.milestoneDate ||
                                      event.timestamp ||
                                      "",
                                  ).toLocaleString()}
                                </time>
                              </div>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
