import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { Booking, BookingStatus } from '../../types';
import { MapLeaflet } from '../common/MapLeaflet';
import { formatRelativeTime } from '../../utils/geo';
import { ComplaintModal } from './ComplaintModal';
import {
  Navigation,
  PhoneCall,
  MessageSquare,
  Share2,
  Clock,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Wrench,
  CreditCard,
  ChevronRight,
  ChevronLeft,
  ArrowLeft,
  FileText,
  Copy,
  Check,
  XCircle,
  MapPin,
  ExternalLink
} from 'lucide-react';

interface TrackingScreenProps {
  bookingId?: string;
  refreshKey?: number;
  onOpenChat: (bookingId: string) => void;
  onOpenPayment: (bookingId: string) => void;
  onOpenReview: (bookingId: string, mechanicId?: string) => void;
  onBackToHome: () => void;
}

export const TrackingScreen: React.FC<TrackingScreenProps> = ({
  bookingId,
  refreshKey,
  onOpenChat,
  onOpenPayment,
  onOpenReview,
  onBackToHome
}) => {
  const { user, detectLocation } = useAuth();
  const [booking, setBooking] = useState<(Booking & { mechanicOnline?: boolean }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [simulatedCall, setSimulatedCall] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('Vehicle started / problem resolved on my own');
  const [isCancelling, setIsCancelling] = useState(false);
  const [showComplaintModal, setShowComplaintModal] = useState(false);
  const [complaintFeedback, setComplaintFeedback] = useState<string | null>(null);

  // Canonical 6-milestone forward progression timeline (Cancelled displayed via status alert banner)
  const statusSteps = [
    { id: 'requested', label: 'Requested', desc: 'Dispatched to certified mechanic network' },
    { id: 'accepted', label: 'Accepted', desc: 'Certified mechanic confirmed service request' },
    { id: 'en_route', label: 'En Route', desc: 'Mechanic travelling to your location with GPS telemetry' },
    { id: 'arrived', label: 'Arrived', desc: 'Mechanic arrived on-site at breakdown location' },
    { id: 'in_progress', label: 'In Progress', desc: 'Diagnostics, parts installation & repair underway' },
    { id: 'completed', label: 'Completed', desc: 'Repair successfully verified and invoice settled' }
  ];

  const fetchBooking = async () => {
    try {
      if (bookingId) {
        const res = await api.getBooking(bookingId);
        setBooking(res.booking);
        setNetworkError(null);
      } else if (user) {
        const res = await api.getBookings({ customerId: user.id });
        if (res.bookings && res.bookings.length > 0) {
          const active = res.bookings.find(b => !['completed', 'repair_completed', 'payment_completed', 'cancelled'].includes(b.status)) || res.bookings[0];
          setBooking(active);
        }
        setNetworkError(null);
      }
    } catch (err: any) {
      setNetworkError(err?.message || 'Unable to refresh live tracking. Check your connection.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBooking();
    const interval = setInterval(fetchBooking, 4000); // 4s live polling
    return () => clearInterval(interval);
  }, [bookingId, user, refreshKey]);

  const handleShareTrip = () => {
    if (!booking) return;
    const url = window.location.origin + `?track=${booking.id}`;
    navigator.clipboard.writeText(`Track my Roadfix roadside assistance live: ${url}`);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 3000);
  };

  const handleApproveCharge = async (chargeId: string, approved: boolean) => {
    if (!booking) return;
    setActionError(null);
    try {
      const res = await api.approveAdditionalCharge(booking.id, chargeId, approved);
      setBooking(res.booking);
    } catch (err: any) {
      setActionError(err?.message || 'Unable to update additional charge decision. Please retry.');
    }
  };

  const handleCancelBooking = async () => {
    if (!booking || isCancelling) return;
    setActionError(null);
    setIsCancelling(true);
    try {
      const res = await api.updateBookingStatus(booking.id, 'cancelled', `Cancelled by customer: ${cancelReason}`);
      setBooking(res.booking);
      setShowCancelModal(false);
    } catch (err: any) {
      setActionError(err?.message || 'Unable to cancel booking. Please retry.');
    } finally {
      setIsCancelling(false);
    }
  };

  if (loading) {
    return (
      <div className="py-20 text-center space-y-3">
        <div className="w-10 h-10 border-4 border-amber-500 border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-xs text-slate-400">Loading live tracking telemetry...</p>
      </div>
    );
  }

  if (!booking) {
    return (
      <div className="p-8 text-center space-y-4 max-w-md mx-auto">
        <div className="w-12 h-12 rounded-full bg-[#111A2E] border border-[#1E2C48] text-[#94A3B8] flex items-center justify-center mx-auto">
          <Navigation className="w-6 h-6" />
        </div>
        <h3 className="text-base font-extrabold text-[#F1F5F9] font-heading">No Active Roadside Booking</h3>
        <p className="text-xs text-[#94A3B8]">
          You currently don't have an ongoing roadside assistance request.
        </p>
        <button
          onClick={onBackToHome}
          className="px-6 py-2.5 rounded-xl bg-[#FFB51B] hover:bg-[#FFD166] text-[#080D1C] font-extrabold text-xs flex items-center gap-1.5 mx-auto btn-primary-amber"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Return to Dashboard</span>
        </button>
      </div>
    );
  }

  // Map booking status to 0..5 milestone index
  const getStepIndex = (status: BookingStatus) => {
    switch (status) {
      case 'requested': return 0;
      case 'accepted': return 1;
      case 'preparing_equipment':
      case 'en_route':
      case 'travelling': return 2;
      case 'arrived': return 3;
      case 'diagnosis_started':
      case 'in_progress':
      case 'repair_in_progress': return 4;
      case 'completed':
      case 'repair_completed':
      case 'payment_completed': return 5;
      default: return 0;
    }
  };
  const currentStepIndex = getStepIndex(booking.status);

  const getStepTimestamp = (stepIdx: number): string | null => {
    const match = (booking.timeline || []).find(t => getStepIndex(t.status) === stepIdx);
    return match ? match.timestamp : null;
  };

  // Pending charges that need customer decision
  const pendingCharges = booking.additionalCharges?.filter(c => !c.approvedByCustomer);

  // Google Maps URL with Live Route Navigation
  const googleMapsRouteUrl = booking.mechanicLat && booking.mechanicLng
    ? `https://www.google.com/maps/dir/?api=1&origin=${booking.mechanicLat},${booking.mechanicLng}&destination=${booking.customerLat},${booking.customerLng}`
    : `https://www.google.com/maps?q=${booking.customerLat},${booking.customerLng}`;

  return (
    <div className="space-y-6 pb-12 animate-in fade-in">
      {/* Universal Top Navigation Bar with Back Button & Direct Action */}
      <div className="flex items-center justify-between gap-3">
        <button
          onClick={onBackToHome}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#111A2E] dark:bg-[#111A2E] light:bg-white hover:bg-[#1E2C48] light:hover:bg-[#EFECE5] text-[#94A3B8] dark:text-[#94A3B8] light:text-[#111215] border border-[#1E2C48] dark:border-[#1E2C48] light:border-[#111215] text-xs font-bold transition-colors shadow-md light:shadow-[2px_2px_0px_#111215] font-heading cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 text-[#FFB51B] dark:text-[#FFB51B] light:text-[#92400E]" />
          <span>← Back to Dashboard</span>
        </button>

        <div className="flex items-center gap-2">
          {/* Google Maps External Link */}
          <a
            href={googleMapsRouteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#111A2E] dark:bg-[#111A2E] light:bg-white hover:bg-[#1E2C48] light:hover:bg-[#EFECE5] text-[#FFD166] dark:text-[#FFD166] light:text-[#92400E] border border-[#FFB51B]/30 dark:border-[#FFB51B]/30 light:border-[#111215] text-xs font-bold transition-all shadow-md light:shadow-[2px_2px_0px_#111215] cursor-pointer"
          >
            <MapPin className="w-3.5 h-3.5 text-[#FFB51B] dark:text-[#FFB51B] light:text-[#92400E]" />
            <span>Open in Google Maps ↗</span>
          </a>

          {/* Cancel Button (if active) */}
          {booking.status !== 'cancelled' && booking.status !== 'payment_completed' && (
            <button
              onClick={() => setShowCancelModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 text-red-400 light:text-[#B91C1C] border border-red-500/30 light:border-[#B91C1C] text-xs font-bold transition-colors cursor-pointer"
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>Cancel Request</span>
            </button>
          )}
        </div>
      </div>

      {/* Booking Cancelled Notice */}
      {networkError && (
        <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs flex items-center justify-between gap-2">
          <span>⚠️ {networkError}</span>
          <button
            onClick={fetchBooking}
            className="px-3 py-1 rounded-lg bg-amber-500 text-slate-950 font-bold text-[11px]"
          >
            Retry
          </button>
        </div>
      )}

      {actionError && (
        <div className="p-3 rounded-2xl bg-red-950/70 border border-red-500/50 text-red-200 text-xs flex items-center justify-between gap-2">
          <span>⚠️ {actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="px-2.5 py-1 rounded-lg bg-red-500 text-white font-bold text-[11px] shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {booking.status !== 'cancelled' && booking.status !== 'payment_completed' && (booking.mechanicGpsStatus === 'disconnected' || booking.mechanicGpsStatus === 'stale' || booking.mechanicOnline === false) && (
        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/40 text-amber-200 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              {booking.mechanicOnline === false
                ? 'Mechanic appears offline. Showing last recorded coordinates.'
                : booking.mechanicGpsStatus === 'disconnected'
                ? 'Mechanic live GPS signal has not updated yet or is disconnected. Showing last known coordinates.'
                : `Mechanic GPS signal is stale (last updated ${formatRelativeTime(booking.mechanicLocationUpdatedAt)}).`}
            </span>
          </div>
          {booking.mechanicLocationUpdatedAt && (
            <span className="font-mono text-[10px] text-amber-300 shrink-0">
              {formatRelativeTime(booking.mechanicLocationUpdatedAt)}
            </span>
          )}
        </div>
      )}

      {booking.status === 'cancelled' && (
        <div className="p-4 rounded-2xl bg-red-500/15 light:bg-[#FEE2E2] border border-red-500/40 light:border-[#B91C1C] text-red-300 light:text-[#991B1B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <XCircle className="w-5 h-5 text-red-400 light:text-[#B91C1C] shrink-0" />
            <div>
              <div className="font-extrabold text-sm text-[#F1F5F9] dark:text-[#F1F5F9] light:text-[#111215] font-heading">This Roadside Request was Cancelled</div>
              <div className="text-xs text-[#94A3B8] dark:text-[#94A3B8] light:text-[#374151] mt-0.5">No charges will be levied. You can request fresh assistance anytime.</div>
            </div>
          </div>
          <button
            onClick={onBackToHome}
            className="px-4 py-2 rounded-xl bg-[#111A2E] dark:bg-[#111A2E] light:bg-white hover:bg-[#1E2C48] light:hover:bg-[#EFECE5] text-[#F1F5F9] dark:text-[#F1F5F9] light:text-[#111215] border border-[#1E2C48] dark:border-[#1E2C48] light:border-[#111215] font-bold text-xs self-start sm:self-auto light:shadow-[2px_2px_0px_#111215] cursor-pointer"
          >
            Return to Dashboard
          </button>
        </div>
      )}

      {/* Top Header Card */}
      <div className="auto-fade-in-up flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-3xl bg-[#111A2E] dark:bg-[#111A2E] light:bg-white border border-[#1E2C48] dark:border-[#1E2C48] light:border-[#111215] shadow-xl light:shadow-[4px_4px_0px_#111215]">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-2xl bg-[#FFB51B]/15 light:bg-amber-100 border border-[#FFB51B]/30 light:border-[#92400E]/30 flex items-center justify-center shrink-0">
            <Navigation className="w-6 h-6 text-[#FFB51B] dark:text-[#FFB51B] light:text-[#92400E] animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-xs font-bold text-[#FFB51B] dark:text-[#FFB51B] light:text-[#92400E] bg-[#FFB51B]/10 light:bg-amber-100/80 px-2.5 py-0.5 rounded-lg border border-[#FFB51B]/20 light:border-[#92400E]/30">
                {booking.id}
              </span>
              <span className="text-xs px-2.5 py-0.5 rounded-lg bg-[#080D1C] dark:bg-[#080D1C] light:bg-[#EFECE5] text-[#94A3B8] dark:text-[#94A3B8] light:text-[#111215] border border-[#1E2C48] dark:border-[#1E2C48] light:border-[#111215] font-semibold capitalize font-heading">
                {booking.vehicleInfo.make} {booking.vehicleInfo.model} ({booking.vehicleInfo.regNo})
              </span>
            </div>
            <div className="flex items-center gap-2.5 mt-1 flex-wrap">
              <h2 className="text-lg sm:text-xl font-extrabold text-[#F1F5F9] dark:text-[#F1F5F9] light:text-[#111215] font-heading">
                Live Status:
              </h2>
              <span 
                key={booking.status}
                className="animate-badge-pop inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-xs font-black uppercase tracking-wider bg-amber-500/15 border border-amber-500/40 text-amber-400 dark:text-amber-400 light:text-[#92400E] light:bg-amber-100"
              >
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
                {booking.status.replace(/_/g, ' ')}
              </span>
            </div>
            <p className="text-xs text-[#94A3B8] dark:text-[#94A3B8] light:text-[#374151] mt-0.5">
              {booking.customerAddress}
            </p>
          </div>
        </div>

        {/* Action buttons: Call, Chat, Share */}
        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <button
            onClick={() => setSimulatedCall(true)}
            className="btn-auto px-3.5 py-2 rounded-xl bg-[#10B981]/15 dark:bg-[#10B981]/15 light:bg-emerald-50 hover:bg-[#10B981]/25 light:hover:bg-emerald-100 text-[#10B981] dark:text-[#10B981] light:text-[#047857] border border-[#10B981]/40 dark:border-[#10B981]/40 light:border-[#047857] text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <PhoneCall className="w-3.5 h-3.5" />
            <span>Call Mechanic</span>
          </button>

          <button
            onClick={() => onOpenChat(booking.id)}
            className="btn-auto px-3.5 py-2 rounded-xl bg-[#38BDF8]/15 dark:bg-[#38BDF8]/15 light:bg-sky-50 hover:bg-[#38BDF8]/25 light:hover:bg-sky-100 text-[#38BDF8] dark:text-[#38BDF8] light:text-[#0369A1] border border-[#38BDF8]/40 dark:border-[#38BDF8]/40 light:border-[#0284C7] text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Chat</span>
          </button>

          <button
            onClick={handleShareTrip}
            className="btn-auto px-3.5 py-2 rounded-xl bg-[#080D1C] dark:bg-[#080D1C] light:bg-white hover:bg-[#1E2C48] light:hover:bg-[#EFECE5] text-[#94A3B8] dark:text-[#94A3B8] light:text-[#111215] border border-[#1E2C48] dark:border-[#1E2C48] light:border-[#111215] text-xs font-semibold flex items-center gap-1.5 transition-colors light:shadow-[2px_2px_0px_#111215] cursor-pointer"
          >
            {copiedLink ? <Check className="w-3.5 h-3.5 text-[#10B981] light:text-[#047857]" /> : <Share2 className="w-3.5 h-3.5" />}
            <span>{copiedLink ? 'Link Copied!' : 'Share Trip'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowComplaintModal(true)}
            className="btn-auto px-3.5 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 text-red-400 border border-red-500/30 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Complaint</span>
          </button>
        </div>
      </div>

      {complaintFeedback && (
        <div className="p-3 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-xs flex items-center justify-between gap-2">
          <span>✓ {complaintFeedback}</span>
          <button type="button" onClick={() => setComplaintFeedback(null)} className="text-emerald-300 font-bold">✕</button>
        </div>
      )}

      {/* ADDITIONAL CHARGE APPROVAL ALERT (Section 10) */}
      {pendingCharges && pendingCharges.length > 0 && (
        <div className="auto-fade-in-up p-4 rounded-2xl bg-[#FFB51B]/15 border-2 border-[#FFB51B] space-y-3">
          <div className="flex items-center gap-2 text-[#FFB51B] font-bold text-sm font-heading">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span>Action Required: Mechanic Requested Additional Work & Charges</span>
          </div>
          <p className="text-xs text-[#94A3B8]">
            Before proceeding, please review and approve or reject the following additional parts / labor:
          </p>
          <div className="space-y-2">
            {pendingCharges.map((chg) => (
              <div key={chg.id} className="p-3 rounded-xl bg-[#080D1C] border border-[#1E2C48] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-[#F1F5F9]">{chg.description}</div>
                  <div className="text-xs font-black text-[#FFB51B] font-mono mt-0.5">₹{chg.amount}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleApproveCharge(chg.id, false)}
                    className="btn-auto px-3 py-1.5 rounded-lg bg-[#1E2C48] hover:bg-[#2A3E66] text-[#94A3B8] text-xs font-semibold"
                  >
                    Reject
                  </button>
                  <button
                    onClick={() => handleApproveCharge(chg.id, true)}
                    className="btn-auto px-4 py-1.5 rounded-lg bg-[#10B981] hover:bg-emerald-400 text-[#080D1C] text-xs font-extrabold"
                  >
                    Approve Charge
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Grid: Map & Status Progression */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Live Map */}
        <div className="auto-fade-in-up lg:col-span-2 space-y-4">
          <MapLeaflet
            center={[booking.customerLat, booking.customerLng]}
            zoom={14}
            isSearching={booking.status === 'requested'}
            customerPoint={{
              lat: booking.customerLat,
              lng: booking.customerLng,
              title: `${booking.customerName || 'Customer'} (${booking.vehicleInfo?.model || 'Vehicle'})`,
              subtitle: booking.customerAddress || 'Roadside Location',
              type: 'customer'
            }}
            mechanicPoint={
              booking.mechanicLat && booking.mechanicLng
                ? {
                    lat: booking.mechanicLat,
                    lng: booking.mechanicLng,
                    title: `Mechanic ${booking.mechanicName || ''}`,
                    subtitle: `ETA: ~${booking.etaMinutes} mins • GPS ${booking.mechanicGpsStatus || 'live'} (${formatRelativeTime(booking.mechanicLocationUpdatedAt)})`,
                    type: 'mechanic'
                  }
                : undefined
            }
            showRoute={Boolean(booking.mechanicLat && booking.mechanicLng)}
            routeGeometry={booking.routeGeometry}
            height="400px"
          />

          {/* Mechanic Card */}
          <div className="p-4 rounded-2xl bg-[#111A2E] dark:bg-[#111A2E] light:bg-white border border-[#1E2C48] dark:border-[#1E2C48] light:border-[#111215] light:shadow-[4px_4px_0px_#111215] flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <img
                src={booking.mechanicAvatar || 'https://images.unsplash.com/photo-1622253692010-333f2da6031d?auto=format&fit=crop&w=200&q=80'}
                alt={booking.mechanicName || 'Mechanic'}
                className="w-12 h-12 rounded-xl object-cover ring-2 ring-[#FFB51B]/40 shrink-0"
              />
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-extrabold text-[#F1F5F9] dark:text-[#F1F5F9] light:text-[#111215] font-heading">{booking.mechanicName || 'Assigned Technician'}</h4>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#10B981]/20 light:bg-emerald-50 text-[#10B981] light:text-[#047857] border border-[#10B981]/30 light:border-[#047857] flex items-center gap-0.5">
                    <ShieldCheck className="w-3 h-3" />
                    Verified
                  </span>
                </div>
                <p className="text-xs text-[#94A3B8] dark:text-[#94A3B8] light:text-[#374151]">Roadfix Mobile Rescue Unit</p>
                <div className="text-xs text-[#FFB51B] dark:text-[#FFB51B] light:text-[#92400E] font-bold mt-1">
                  📞 {booking.mechanicPhone || 'Phone unavailable'}
                </div>
              </div>
            </div>

            <div className="text-right">
              <div className="flex items-center justify-end gap-1.5 mb-1">
                <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                  booking.mechanicGpsStatus === 'live'
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                    : booking.mechanicGpsStatus === 'stale'
                    ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                    : 'bg-red-500/15 border-red-500/30 text-red-400'
                }`}>
                  {booking.mechanicGpsStatus === 'live'
                    ? `GPS Live • ${formatRelativeTime(booking.mechanicLocationUpdatedAt)}`
                    : booking.mechanicGpsStatus === 'stale'
                    ? `GPS Stale • ${formatRelativeTime(booking.mechanicLocationUpdatedAt)}`
                    : 'GPS Offline / Last Known'}
                </span>
              </div>
              <div className="text-[10px] text-[#94A3B8] dark:text-[#94A3B8] light:text-[#374151] uppercase tracking-wider font-heading">
                {['arrived', 'diagnosis_started', 'in_progress', 'repair_in_progress', 'completed', 'repair_completed', 'payment_completed'].includes(booking.status)
                  ? 'Status'
                  : 'Estimated Arrival'}
              </div>
              <div className="text-base sm:text-lg font-black text-[#10B981] light:text-[#047857] flex items-center justify-end gap-1.5">
                {['arrived', 'diagnosis_started', 'in_progress', 'repair_in_progress', 'completed', 'repair_completed', 'payment_completed'].includes(booking.status) ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 light:text-[#047857] text-xs font-black uppercase">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                    On-Site
                  </span>
                ) : (
                  <span>~{booking.etaMinutes || 15} Mins</span>
                )}
              </div>
              <div className="text-[10px] text-[#94A3B8] dark:text-[#94A3B8] light:text-[#374151]">
                {booking.roadDistanceKm ?? booking.distanceKm} km {booking.distanceSource === 'routing_service' ? '(Road route)' : 'road est.'}
                {booking.straightLineDistanceKm !== undefined ? ` • ${booking.straightLineDistanceKm} km straight-line` : ''}
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: 6-Step Timeline & Bill Summary */}
        <div className="auto-fade-in-up space-y-4" style={{ animationDelay: '100ms' }}>
          {/* Timeline */}
          <div className="p-5 rounded-2xl bg-[#111A2E] dark:bg-[#111A2E] light:bg-white border border-[#1E2C48] dark:border-[#1E2C48] light:border-[#111215] light:shadow-[4px_4px_0px_#111215] space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#FFB51B] dark:text-[#FFB51B] light:text-[#92400E] font-heading">
                Assistance Progress Timeline
              </h3>
              <span className="text-[11px] font-mono text-emerald-400 font-bold">
                Step {currentStepIndex + 1} of {statusSteps.length}
              </span>
            </div>

            {/* Continuous Smooth Connecting Line Container */}
            <div className="relative pl-7 space-y-4">
              {/* Background Grey Track */}
              <div className="absolute left-[11px] top-3 bottom-4 w-0.5 bg-[#1E2C48] dark:bg-[#1E2C48] light:bg-[#111215]/20 rounded-full" />
              
              {/* Active Smooth Fill Line */}
              <div 
                className="absolute left-[11px] top-3 w-0.5 bg-gradient-to-b from-[#10B981] via-[#10B981] to-[#FFB51B] rounded-full timeline-progress-fill transition-all duration-700 ease-out"
                style={{
                  height: `${Math.min(100, Math.max(0, (currentStepIndex / (statusSteps.length - 1)) * 100))}%`
                }}
              />

              {statusSteps.map((step, idx) => {
                const isPassed = currentStepIndex > idx;
                const isCurrent = currentStepIndex === idx;
                const stepTs = getStepTimestamp(idx);

                return (
                  <div key={step.id} className="relative group text-left">
                    {/* Circle Milestone Indicator */}
                    <div
                      className={`absolute -left-[27px] top-0.5 w-[22px] h-[22px] rounded-full flex items-center justify-center transition-all duration-300 ${
                        isCurrent
                          ? 'bg-[#FFB51B] text-[#080D1C] border-2 border-white dark:border-slate-900 timeline-milestone-active'
                          : isPassed
                          ? 'bg-[#10B981] text-[#080D1C] border-2 border-emerald-300 dark:border-emerald-950 shadow-[0_0_10px_rgba(16,185,129,0.35)]'
                          : 'bg-[#080D1C] dark:bg-[#080D1C] light:bg-[#EFECE5] border-2 border-[#1E2C48] dark:border-[#1E2C48] light:border-[#111215] text-[#64748B]'
                      }`}
                    >
                      {isPassed ? (
                        <Check className="w-3.5 h-3.5 text-white dark:text-[#080D1C] stroke-[3] animate-checkmark-pop" />
                      ) : isCurrent ? (
                        <div className="w-2 h-2 rounded-full bg-[#080D1C] animate-ping" />
                      ) : (
                        <span className="text-[10px] font-bold">{idx + 1}</span>
                      )}
                    </div>

                    <div>
                      <div className="flex items-center gap-2">
                        <h4
                          className={`text-xs font-bold font-heading transition-colors ${
                            isCurrent
                              ? 'text-[#FFB51B] dark:text-[#FFB51B] light:text-[#92400E]'
                              : isPassed
                              ? 'text-[#F1F5F9] dark:text-[#F1F5F9] light:text-[#111215]'
                              : 'text-[#64748B] dark:text-[#64748B] light:text-[#4B5563]'
                          }`}
                        >
                          {step.label}
                        </h4>
                        {isCurrent && (
                          <span className="animate-badge-pop text-[9px] px-1.5 py-0.2 rounded font-black uppercase bg-[#FFB51B]/20 text-[#FFB51B] dark:text-[#FFB51B] light:text-[#92400E] border border-[#FFB51B]/30">
                            Active
                          </span>
                        )}
                        {isPassed && (
                          <span className="text-[9px] text-emerald-400 font-bold">✓ Completed</span>
                        )}
                        {stepTs && (
                          <span className="text-[9px] font-mono text-slate-400 ml-auto">
                            {new Date(stepTs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#94A3B8] dark:text-[#94A3B8] light:text-[#374151] mt-0.5">
                        {step.desc}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Bill summary & Payment triggers */}
          <div className="p-5 rounded-2xl bg-[#111A2E] dark:bg-[#111A2E] light:bg-white border border-[#1E2C48] dark:border-[#1E2C48] light:border-[#111215] light:shadow-[4px_4px_0px_#111215] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[#94A3B8] dark:text-[#94A3B8] light:text-[#111215] uppercase font-bold tracking-wider font-heading">
                {booking.pricing.isFinal ? 'Final Total Bill' : 'Current Estimated Cost'}
              </span>
              <span className="text-lg font-black text-[#FFB51B] dark:text-[#FFB51B] light:text-[#92400E] font-mono">
                ₹{booking.pricing.total}
              </span>
            </div>

            <div className="space-y-1.5 text-xs text-[#94A3B8] dark:text-[#94A3B8] light:text-[#374151] border-t border-[#1E2C48] dark:border-[#1E2C48] light:border-[#111215]/20 pt-2">
              <div className="flex justify-between">
                <span>Base Service</span>
                <span className="font-mono text-white dark:text-white light:text-[#111215] font-bold">₹{booking.pricing.baseService}</span>
              </div>
              <div className="flex justify-between">
                <span>Travel Fee</span>
                <span className="font-mono text-white dark:text-white light:text-[#111215] font-bold">₹{booking.pricing.travelCharge}</span>
              </div>
              <div className="flex justify-between">
                <span>Labour</span>
                <span className="font-mono text-white dark:text-white light:text-[#111215] font-bold">₹{booking.pricing.labour}</span>
              </div>
              {booking.pricing.parts > 0 && (
                <div className="flex justify-between">
                  <span>Parts Installed</span>
                  <span className="font-mono text-white dark:text-white light:text-[#111215] font-bold">₹{booking.pricing.parts}</span>
                </div>
              )}
              {booking.pricing.additionalCharges > 0 && (
                <div className="flex justify-between text-[#FFD166] dark:text-[#FFD166] light:text-[#92400E] font-bold">
                  <span>Approved Additional Charges</span>
                  <span className="font-mono">₹{booking.pricing.additionalCharges}</span>
                </div>
              )}
            </div>

            {/* If repair is completed, show Proceed to Payment button */}
            {(booking.status === 'repair_completed' || booking.status === 'completed') && (
              <button
                onClick={() => onOpenPayment(booking.id)}
                className="w-full py-3 rounded-xl bg-[#10B981] hover:bg-emerald-400 text-[#080D1C] font-extrabold text-sm flex items-center justify-center gap-2 shadow-xl shadow-emerald-500/25 transition-transform hover:scale-[1.02]"
              >
                <CreditCard className="w-4 h-4" />
                <span>Repair Finished — Pay Now (₹{Math.round(booking.pricing.total) + Math.round(Math.round(booking.pricing.total) * 0.18)} incl. GST)</span>
              </button>
            )}

            {/* If payment completed, show invoice & rate button */}
            {booking.status === 'payment_completed' && (
              <div className="space-y-2 pt-2">
                <div className="p-2.5 rounded-xl bg-[#10B981]/15 border border-[#10B981]/30 text-[#10B981] text-xs font-bold text-center flex items-center justify-center gap-1.5 font-heading">
                  <CheckCircle2 className="w-4 h-4" />
                  Payment Completed & Settled
                </div>
                <button
                  onClick={() => onOpenPayment(booking.id)}
                  className="w-full py-2.5 rounded-xl bg-[#080D1C] hover:bg-[#1E2C48] border border-[#1E2C48] text-[#F1F5F9] font-bold text-xs flex items-center justify-center gap-2 transition-colors"
                >
                  <FileText className="w-4 h-4" />
                  View Digital Tax Invoice
                </button>
                <button
                  onClick={() => onOpenReview(booking.id, booking.mechanicId)}
                  className="w-full py-2.5 rounded-xl bg-[#FFB51B] hover:bg-[#FFD166] text-[#080D1C] font-extrabold text-xs flex items-center justify-center gap-2 btn-primary-amber"
                >
                  Rate & Review Mechanic
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Simulated Phone Call Modal */}
      {simulatedCall && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#080D1C]/80 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-3xl bg-[#111A2E] border border-[#1E2C48] p-6 text-center space-y-4 shadow-2xl animate-in zoom-in-95">
            <div className="w-16 h-16 rounded-full bg-[#10B981]/20 border-2 border-[#10B981] flex items-center justify-center mx-auto text-[#10B981] animate-pulse">
              <PhoneCall className="w-8 h-8" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-[#F1F5F9] font-heading">Calling {booking.mechanicName}...</h3>
              <p className="text-xs text-[#94A3B8] mt-1">{booking.mechanicPhone || 'Phone unavailable'}</p>
              <p className="text-[11px] text-[#FFB51B] mt-2 font-mono">Simulated In-App Roadfix Voice Link Connected</p>
            </div>
            <button
              onClick={() => setSimulatedCall(false)}
              className="w-full py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs transition-colors"
            >
              End Call
            </button>
          </div>
        </div>
      )}

      {/* Cancel Request Confirmation Modal */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#080D1C]/80 backdrop-blur-sm animate-in fade-in">
          <div className="w-full max-w-md rounded-3xl bg-[#111A2E] border border-red-500/40 p-6 space-y-4 shadow-2xl animate-in zoom-in-95">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-red-500/20 border border-red-500/30 flex items-center justify-center text-red-400 shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-[#F1F5F9] font-heading">Cancel Roadside Assistance?</h3>
                <p className="text-xs text-[#94A3B8]">Request: <span className="font-mono text-[#FFB51B]">{booking.id}</span></p>
              </div>
            </div>

            <p className="text-xs text-[#94A3B8]">
              Are you sure you want to cancel this breakdown request? The assigned mechanic ({booking.mechanicName || 'Technician'}) will be notified immediately.
            </p>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-[#F1F5F9] block">Select Cancellation Reason:</label>
              <select
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-[#080D1C] border border-[#1E2C48] text-xs text-[#F1F5F9] focus:outline-none focus:border-red-400 field-input"
              >
                <option value="Vehicle started / problem resolved on my own">Vehicle started / problem resolved on my own</option>
                <option value="Found another local mechanic nearby">Found another local mechanic nearby</option>
                <option value="ETA is taking too long">ETA is taking too long</option>
                <option value="Towing / Family help arrived">Towing / Family help arrived</option>
                <option value="Booked by mistake">Booked by mistake</option>
                <option value="Other reason">Other reason</option>
              </select>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#1E2C48]">
              <button
                onClick={() => setShowCancelModal(false)}
                className="px-4 py-2 rounded-xl bg-[#080D1C] hover:bg-[#1E2C48] text-[#94A3B8] text-xs font-semibold"
              >
                Keep Request
              </button>
              <button
                disabled={isCancelling}
                onClick={handleCancelBooking}
                className="px-5 py-2 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-red-600/30"
              >
                <XCircle className="w-4 h-4" />
                <span>{isCancelling ? 'Cancelling...' : 'Confirm Cancellation'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <ComplaintModal
        bookingId={booking.id}
        mechanicName={booking.mechanicName}
        isOpen={showComplaintModal}
        onClose={() => setShowComplaintModal(false)}
        onComplaintSubmitted={(comp) => {
          setComplaintFeedback(`Complaint ${comp.id} submitted (${comp.status}). Track resolution status in Repair History.`);
        }}
      />
    </div>
  );
};

