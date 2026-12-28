import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { Booking, MechanicProfile } from '../../types';
import { formatRelativeTime } from '../../utils/geo';
import {
  Wrench,
  DollarSign,
  Star,
  CheckCircle2,
  Navigation,
  Clock,
  PhoneCall,
  ShieldCheck,
  ChevronRight,
  AlertCircle,
  ToggleLeft,
  ToggleRight,
  MapPin,
  Car
} from 'lucide-react';

interface MechanicDashboardProps {
  onOpenJobScreen: (bookingId: string) => void;
  onOpenChat: (bookingId: string) => void;
}

export const MechanicDashboard: React.FC<MechanicDashboardProps> = ({
  onOpenJobScreen,
  onOpenChat
}) => {
  const { user } = useAuth();
  const [profile, setProfile] = useState<MechanicProfile | null>(null);
  const [requests, setRequests] = useState<Booking[]>([]);
  const [activeJob, setActiveJob] = useState<Booking | null>(null);
  const [completedJobs, setCompletedJobs] = useState<Booking[]>([]);
  const [reviews, setReviews] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastRetryAction, setLastRetryAction] = useState<(() => void) | null>(null);
  const [isTogglingOnline, setIsTogglingOnline] = useState(false);
  const [processingBookingId, setProcessingBookingId] = useState<string | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'detecting' | 'granted' | 'denied' | 'unavailable'>('idle');

  const syncLocation = () => {
    if (!navigator.geolocation) {
      setGpsStatus('unavailable');
      return;
    }
    setGpsStatus('detecting');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsStatus('granted');
        if (user) {
          api.updateMechanicStatus(
            user.id,
            undefined,
            pos.coords.latitude,
            pos.coords.longitude,
            pos.coords.accuracy
          ).catch(() => {});
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus('denied');
        } else {
          setGpsStatus('unavailable');
        }
        if (user) {
          api.updateMechanicStatus(user.id, undefined, undefined, undefined, undefined, true).catch(() => {});
        }
      },
      { timeout: 8000, enableHighAccuracy: true }
    );
  };

  const fetchMechanicData = async () => {
    if (!user) return;
    try {
      setLoading(true);
      setDashboardError(null);
      const [mechRes, bookingsRes, reviewsRes] = await Promise.all([
        api.getMechanic(user.id),
        api.getBookings({ mechanicId: user.id }),
        api.getReviews(user.id)
      ]);

      setProfile(mechRes.mechanic.profile);
      setReviews(reviewsRes.reviews || []);

      const all = bookingsRes.bookings || [];
      const incoming = all.filter(b => b.status === 'requested');
      const active = all.find(b =>
        ['accepted', 'preparing_equipment', 'en_route', 'travelling', 'arrived', 'diagnosis_started', 'in_progress', 'repair_in_progress'].includes(b.status)
      );
      const completed = all.filter(b => ['completed', 'repair_completed', 'payment_completed'].includes(b.status));

      setRequests(incoming);
      setActiveJob(active || null);
      setCompletedJobs(completed);
    } catch (err: any) {
      setDashboardError(err?.message || 'Unable to sync incoming mechanic requests. Please check your connection.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMechanicData();
    syncLocation();
    const interval = setInterval(fetchMechanicData, 8000);
    return () => clearInterval(interval);
  }, [user]);

  const handleToggleOnline = async () => {
    if (!user || !profile || isTogglingOnline) return;
    setIsTogglingOnline(true);
    setActionError(null);
    setLastRetryAction(null);
    const newStatus = !profile.isOnline;
    let lat = profile.currentLat;
    let lng = profile.currentLng;
    if (newStatus && navigator.geolocation) {
      try {
        const pos = await new Promise<GeolocationPosition>((res, rej) =>
          navigator.geolocation.getCurrentPosition(res, rej, { timeout: 4000, enableHighAccuracy: true })
        );
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
        setGpsStatus('granted');
      } catch {
        // preserve last known
      }
    }
    try {
      const validCoords = typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
      const res = await api.updateMechanicStatus(
        user.id,
        newStatus,
        validCoords ? lat : undefined,
        validCoords ? lng : undefined
      );
      setProfile(res.profile || { ...profile, isOnline: newStatus, currentLat: lat, currentLng: lng });
    } catch (err: any) {
      setActionError(err?.message || 'Failed to update online status. Check your connection.');
      setLastRetryAction(() => () => handleToggleOnline());
    } finally {
      setIsTogglingOnline(false);
    }
  };

  const handleAcceptRequest = async (bookingId: string) => {
    if (processingBookingId) return;
    setActionError(null);
    setLastRetryAction(null);
    if (activeJob) {
      setActionError(`Finish active job ${activeJob.id} before accepting another request.`);
      return;
    }
    setProcessingBookingId(bookingId);
    try {
      let lat: number | undefined = undefined;
      let lng: number | undefined = undefined;
      if (navigator.geolocation) {
        try {
          const pos = await new Promise<GeolocationPosition>((res, rej) =>
            navigator.geolocation.getCurrentPosition(res, rej, { timeout: 3000, enableHighAccuracy: true })
          );
          lat = pos.coords.latitude;
          lng = pos.coords.longitude;
          setGpsStatus('granted');
        } catch {
          // ignore
        }
      }
      await api.updateBookingStatus(bookingId, 'accepted', 'Mechanic accepted service request', lat, lng);
      await fetchMechanicData();
      onOpenJobScreen(bookingId);
    } catch (err: any) {
      setActionError(err?.message || 'Unable to accept booking. Please retry.');
      setLastRetryAction(() => () => handleAcceptRequest(bookingId));
    } finally {
      setProcessingBookingId(null);
    }
  };

  const handleRejectRequest = async (bookingId: string) => {
    if (processingBookingId) return;
    setActionError(null);
    setLastRetryAction(null);
    setProcessingBookingId(bookingId);
    try {
      await api.updateBookingStatus(bookingId, 'cancelled', 'Mechanic is occupied with another repair');
      await fetchMechanicData();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to decline booking. Please retry.');
      setLastRetryAction(() => () => handleRejectRequest(bookingId));
    } finally {
      setProcessingBookingId(null);
    }
  };

  return (
    <div className="space-y-6 pb-12 animate-in fade-in text-left">
      {/* Top Profile & Availability Bar */}
      <div className="p-6 rounded-3xl bg-[#111A2E] border border-[#1E2C48] shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-5">
        <div className="flex items-start gap-4">
          <img
            src={user?.avatar || 'https://images.unsplash.com/photo-1622253692010-333f2da6031d?auto=format&fit=crop&w=200&q=80'}
            alt={user?.name}
            className="w-16 h-16 rounded-2xl object-cover ring-2 ring-[#FFB51B]/40 shrink-0"
          />
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-xl font-extrabold text-[#F1F5F9] font-heading">{user?.name}</h2>
              <span className="font-signature text-base text-[#FFB51B] dark:text-[#FFB51B] light:text-[#D99000] font-semibold -rotate-1 select-none whitespace-nowrap hidden sm:inline-block">
                "Ready when you need us."
              </span>
              {profile?.isVerified ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#10B981]/20 text-[#10B981] border border-[#10B981]/30 text-[10px] font-bold">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Verified Pro
                </span>
              ) : profile ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                  <Clock className="w-3.5 h-3.5" />
                  Pending Verification
                </span>
              ) : null}
            </div>
            <p className="text-xs text-[#94A3B8]">{profile?.workshopName || 'Certified Mobile Workshop'}</p>
            <div className="flex items-center gap-3 text-xs text-[#94A3B8] mt-1.5 flex-wrap">
              <span className="text-[#FFB51B] font-bold">★ {profile?.rating || 4.9}</span>
              <span>({profile?.reviewCount || 0} reviews)</span>
              <span>•</span>
              <span>{profile?.experienceYears || 8} yrs experience</span>
              <span>•</span>
              <span className="text-[#94A3B8]">📍 {profile?.address}</span>
            </div>
          </div>
        </div>

        {/* Online/Offline Toggle */}
        <div className="flex items-center gap-3 bg-[#080D1C]/80 p-3 rounded-2xl border border-[#1E2C48] shrink-0">
          <div className="text-right">
            <div className="text-xs font-bold text-[#F1F5F9] font-heading">
              {profile?.isOnline ? 'Online for Dispatch' : 'Offline / Off Duty'}
            </div>
            <div className="text-[10px] text-[#94A3B8]">
              {profile?.isOnline ? 'Receiving emergency pings' : 'Requests will be rerouted'}
            </div>
            <div className="flex items-center gap-1.5 mt-1 justify-end">
              <span className={`w-2 h-2 rounded-full ${
                gpsStatus === 'granted' ? 'bg-emerald-400 animate-pulse' :
                gpsStatus === 'detecting' ? 'bg-amber-400 animate-pulse' :
                gpsStatus === 'denied' ? 'bg-rose-400' : 'bg-slate-500'
              }`} />
              <span className="text-[10px] text-slate-400 font-mono">
                {gpsStatus === 'granted' ? `Live GPS • ${formatRelativeTime(profile?.lastLocationUpdatedAt)}` :
                 gpsStatus === 'detecting' ? 'Acquiring GPS...' :
                 gpsStatus === 'denied' ? 'GPS Denied (Base)' : 'GPS Disconnected'}
              </span>
            </div>
          </div>
          <button
            type="button"
            disabled={isTogglingOnline}
            onClick={handleToggleOnline}
            className={`p-1.5 rounded-xl transition-colors disabled:opacity-50 ${
              profile?.isOnline ? 'text-[#10B981]' : 'text-slate-600'
            }`}
          >
            {profile?.isOnline ? (
              <ToggleRight className="w-10 h-10" />
            ) : (
              <ToggleLeft className="w-10 h-10" />
            )}
          </button>
        </div>
      </div>

      {dashboardError && (
        <div className="p-4 rounded-2xl bg-red-950/70 border border-red-500/50 text-red-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{dashboardError}</span>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={fetchMechanicData}
            className="px-3.5 py-1.5 rounded-xl bg-red-500 hover:bg-red-400 disabled:opacity-50 text-white font-bold text-xs shrink-0"
          >
            {loading ? 'Retrying...' : 'Retry'}
          </button>
        </div>
      )}

      {/* METRICS COUNTER CARDS */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-[#111A2E] border border-[#1E2C48] space-y-1">
          <span className="text-[10px] uppercase font-bold text-[#94A3B8] tracking-wider font-heading">Today's Earnings</span>
          <div className="text-2xl font-black text-[#10B981] font-mono">
            ₹{(profile?.todayEarnings ?? 0).toLocaleString()}
          </div>
          <span className="text-[10px] text-[#64748B]">Settled today</span>
        </div>

        <div className="p-5 rounded-2xl bg-[#111A2E] border border-[#1E2C48] space-y-1">
          <span className="text-[10px] uppercase font-bold text-[#94A3B8] tracking-wider font-heading">Total Revenue</span>
          <div className="text-2xl font-black text-[#FFB51B] font-mono">
            ₹{((profile?.totalEarnings ?? 0) / 1000).toFixed(1)}k
          </div>
          <span className="text-[10px] text-[#64748B]">Lifetime on Roadfix</span>
        </div>

        <div className="p-5 rounded-2xl bg-[#111A2E] border border-[#1E2C48] space-y-1">
          <span className="text-[10px] uppercase font-bold text-[#94A3B8] tracking-wider font-heading">Completed Repairs</span>
          <div className="text-2xl font-black text-[#38BDF8] font-mono">
            {profile?.totalRepairs ?? 0}
          </div>
          <span className="text-[10px] text-[#64748B]">Verified service jobs</span>
        </div>

        <div className="p-5 rounded-2xl bg-[#111A2E] border border-[#1E2C48] space-y-1">
          <span className="text-[10px] uppercase font-bold text-[#94A3B8] tracking-wider font-heading">Customer Rating</span>
          <div className="text-2xl font-black text-[#FFB51B] font-mono flex items-center gap-1">
            <span>{profile?.rating ?? 5.0}</span>
            <Star className="w-5 h-5 fill-[#FFB51B] text-[#FFB51B]" />
          </div>
          <span className="text-[10px] text-[#64748B]">{profile?.reviewCount ?? 0} customer review(s)</span>
        </div>
      </div>

      {/* ACTIVE JOB BANNER (If mechanic currently on a job) */}
      {activeJob && (
        <div className="p-5 rounded-3xl bg-gradient-to-r from-[#FFB51B]/15 via-[#111A2E] to-[#111A2E] border-2 border-[#FFB51B]/60 shadow-xl space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-xl bg-[#FFB51B]/20 border border-[#FFB51B]/40 flex items-center justify-center text-[#FFB51B] shrink-0">
                <Wrench className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-[#FFB51B] text-[#080D1C] font-heading">
                    Active Job In Progress
                  </span>
                  <span className="font-mono text-xs text-[#FFB51B] font-bold">{activeJob.id}</span>
                </div>
                <h3 className="text-base font-extrabold text-[#F1F5F9] font-heading mt-1">
                  {activeJob.customerName} • {activeJob.vehicleInfo.make} {activeJob.vehicleInfo.model}
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Status: <strong className="text-[#FFB51B] uppercase">{activeJob.status.replace(/_/g, ' ')}</strong> • Location: {activeJob.customerAddress}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => onOpenChat(activeJob.id)}
                className="px-4 py-2.5 rounded-xl bg-[#1E2C48] hover:bg-[#2A3E66] text-[#F1F5F9] font-bold text-xs"
              >
                Chat
              </button>
              <button
                onClick={() => onOpenJobScreen(activeJob.id)}
                className="px-6 py-2.5 rounded-xl bg-[#FFB51B] hover:bg-[#FFD166] text-[#080D1C] font-extrabold text-xs flex items-center gap-1.5 shadow-lg shadow-[#FFB51B]/20 btn-primary-amber"
              >
                <span>Open Job Screen</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 9: NEW SERVICE REQUEST CARDS */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-[#FFB51B]" />
            <h3 className="text-base font-extrabold text-[#F1F5F9] font-heading">Incoming Emergency Requests</h3>
          </div>
          <span className="text-xs text-[#94A3B8]">{requests.length} pending</span>
        </div>

        {actionError && (
          <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-red-200 text-xs flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{actionError}</span>
            </div>
            {lastRetryAction && (
              <button
                type="button"
                onClick={lastRetryAction}
                className="px-3 py-1 rounded-lg bg-red-500 hover:bg-red-400 text-white font-bold text-[11px] shrink-0"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {requests.length === 0 ? (
          <div className="p-8 rounded-2xl bg-[#111A2E] border border-[#1E2C48] text-center text-xs text-[#94A3B8]">
            No pending incoming requests right now. Keep your toggle Online to receive requests.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {requests.map((req) => (
              <div
                key={req.id}
                className="p-5 rounded-2xl bg-[#111A2E] border border-[#FFB51B]/40 space-y-3.5 shadow-lg relative group hover:border-[#FFB51B] transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[10px] font-bold font-mono px-2 py-0.5 rounded bg-[#FFB51B]/20 text-[#FFD166] border border-[#FFB51B]/30">
                      {req.id}
                    </span>
                    <h4 className="text-sm font-extrabold text-[#F1F5F9] font-heading mt-1.5">
                      {req.customerName} ({req.customerPhone})
                    </h4>
                  </div>
                  <div className="text-right">
                    <span className="text-base font-black text-[#FFB51B] font-mono">
                      ₹{req.pricing.total}
                    </span>
                    <div className="text-[10px] text-[#94A3B8]">Estimated Total</div>
                  </div>
                </div>

                <div className="space-y-1 text-xs text-[#94A3B8]">
                  <div className="flex items-center gap-1.5 text-[#F1F5F9] font-medium">
                    <Car className="w-3.5 h-3.5 text-[#94A3B8]" />
                    <span>{req.vehicleInfo.make} {req.vehicleInfo.model} ({req.vehicleInfo.regNo})</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[#94A3B8]">
                    <MapPin className="w-3.5 h-3.5 text-[#FFB51B]" />
                    <span className="truncate">{req.customerAddress}</span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] pt-0.5">
                    <span className="text-[#38BDF8]">📍 {req.distanceKm} km away</span>
                    <span>•</span>
                    <span className="text-[#10B981]">⏱️ ~{req.etaMinutes} mins ETA</span>
                  </div>
                </div>

                {/* AI Problem and Recommended Equipment */}
                <div className="p-3 rounded-xl bg-[#080D1C] border border-[#1E2C48] space-y-1.5 text-xs">
                  <div className="text-[10px] uppercase font-bold text-[#FFB51B] font-heading">
                    AI Diagnosis: {req.aiDiagnosis?.problemTitle || req.problemType}
                  </div>
                  <p className="text-[11px] text-[#94A3B8] line-clamp-2">
                    "{req.problemDescription}"
                  </p>
                  <div className="pt-1 flex flex-wrap gap-1">
                    {req.aiDiagnosis?.requiredEquipment.map((eq, i) => {
                      const hasTool = (profile?.equipment || []).some(pe =>
                        pe.toLowerCase().includes(eq.toLowerCase()) || eq.toLowerCase().includes(pe.toLowerCase())
                      );
                      return (
                        <span
                          key={i}
                          className={`text-[10px] px-2 py-0.5 rounded border ${
                            hasTool
                              ? 'bg-emerald-950/40 text-emerald-300 border-emerald-500/30'
                              : 'bg-amber-950/50 text-amber-300 border-amber-500/40'
                          }`}
                        >
                          {hasTool ? '✓' : '⚠ Missing:'} {eq}
                        </span>
                      );
                    })}
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    disabled={processingBookingId === req.id}
                    onClick={() => handleRejectRequest(req.id)}
                    className="py-2.5 rounded-xl bg-[#1E2C48] hover:bg-[#2A3E66] disabled:opacity-50 text-[#94A3B8] hover:text-[#F1F5F9] font-bold text-xs transition-colors"
                  >
                    {processingBookingId === req.id ? 'Processing...' : 'Decline'}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(activeJob) || processingBookingId === req.id}
                    onClick={() => handleAcceptRequest(req.id)}
                    className="py-2.5 rounded-xl bg-[#FFB51B] hover:bg-[#FFD166] disabled:opacity-40 disabled:cursor-not-allowed text-[#080D1C] font-extrabold text-xs shadow-md shadow-[#FFB51B]/20 btn-primary-amber transition-colors"
                  >
                    {activeJob ? 'Finish Active Job First' : processingBookingId === req.id ? 'Accepting...' : 'Accept & Dispatch'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Customer Reviews Section */}
      <div className="space-y-3">
        <h3 className="text-base font-extrabold text-[#F1F5F9] font-heading flex items-center gap-2">
          <Star className="w-4 h-4 text-[#FFB51B]" />
          Recent Customer Reviews & Feedback
        </h3>
        {reviews.length === 0 ? (
          <div className="p-6 rounded-2xl bg-[#111A2E] border border-[#1E2C48] text-center text-xs text-[#94A3B8]">
            No customer reviews submitted yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {reviews.slice(0, 4).map((rev) => (
              <div key={rev.id} className="p-4 rounded-2xl bg-[#111A2E] border border-[#1E2C48] space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <img
                      src={rev.customerAvatar}
                      alt={rev.customerName}
                      className="w-7 h-7 rounded-full object-cover"
                    />
                    <div>
                      <span className="text-xs font-bold text-[#F1F5F9] block font-heading">{rev.customerName}</span>
                      <span className="text-[10px] text-[#94A3B8]">{new Date(rev.createdAt).toLocaleDateString()}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-[#FFB51B] text-xs font-bold">
                    <span>{rev.overallRating}</span>
                    <Star className="w-3.5 h-3.5 fill-[#FFB51B] text-[#FFB51B]" />
                  </div>
                </div>
                <p className="text-xs text-[#94A3B8] italic">"{rev.comment}"</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
