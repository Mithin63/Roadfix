import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';
import { Booking, BookingStatus, SparePart } from '../../types';
import {
  Wrench,
  Navigation,
  PhoneCall,
  CheckCircle2,
  AlertTriangle,
  Plus,
  DollarSign,
  Car,
  MapPin,
  Clock,
  Sparkles,
  ChevronLeft,
  FileCheck
} from 'lucide-react';

interface MechanicJobScreenProps {
  bookingId: string;
  onBack: () => void;
  onOpenChat: (bookingId: string) => void;
}

export const MechanicJobScreen: React.FC<MechanicJobScreenProps> = ({
  bookingId,
  onBack,
  onOpenChat
}) => {
  const [booking, setBooking] = useState<Booking | null>(null);
  const [loading, setLoading] = useState(true);

  // Mechanic inputs
  const [diagnosisNotes, setDiagnosisNotes] = useState('');
  const [workPerformed, setWorkPerformed] = useState('');
  const [labourCharge, setLabourCharge] = useState(250);

  // Spare parts input
  const [partName, setPartName] = useState('');
  const [partQty, setPartQty] = useState(1);
  const [partPrice, setPartPrice] = useState(0);

  // Additional charge request
  const [showAddCharge, setShowAddCharge] = useState(false);
  const [chargeDesc, setChargeDesc] = useState('');
  const [chargeAmount, setChargeAmount] = useState(0);

  const [gpsActive, setGpsActive] = useState<boolean>(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [retryStatusAction, setRetryStatusAction] = useState<(() => void) | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [checkedEquipment, setCheckedEquipment] = useState<string[]>([]);
  const [equipmentSaving, setEquipmentSaving] = useState(false);
  const [isSavingNotes, setIsSavingNotes] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [notesSavedMsg, setNotesSavedMsg] = useState<string | null>(null);
  const [isAddingPart, setIsAddingPart] = useState(false);
  const [partError, setPartError] = useState<string | null>(null);
  const [isRequestingCharge, setIsRequestingCharge] = useState(false);
  const [chargeError, setChargeError] = useState<string | null>(null);
  const initializedBookingRef = React.useRef<string | null>(null);

  const fetchJob = async () => {
    try {
      const res = await api.getBooking(bookingId);
      setBooking(res.booking);
      setFetchError(null);
      if (initializedBookingRef.current !== res.booking.id) {
        initializedBookingRef.current = res.booking.id;
        setDiagnosisNotes(res.booking.mechanicDiagnosisNotes || '');
        setWorkPerformed(res.booking.workPerformed || '');
        setLabourCharge(res.booking.pricing.labour);
      }
      if (res.booking.equipmentChecklist && res.booking.equipmentChecklist.length > 0) {
        setCheckedEquipment(prev =>
          prev.length > 0
            ? prev
            : res.booking.equipmentChecklist!.filter(i => i.confirmed || i.availableInInventory).map(i => i.name)
        );
      } else if (res.booking.aiDiagnosis?.requiredEquipment) {
        setCheckedEquipment(prev => prev.length > 0 ? prev : res.booking.aiDiagnosis.requiredEquipment);
      }
    } catch (err: any) {
      setFetchError(err?.message || 'Unable to load or refresh booking telemetry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchJob();
    const interval = setInterval(fetchJob, 5000);
    return () => clearInterval(interval);
  }, [bookingId]);

  // Genuine device GPS tracking while on active job
  useEffect(() => {
    if (!booking || ['completed', 'repair_completed', 'payment_completed', 'cancelled'].includes(booking.status)) return;
    if (!navigator.geolocation) {
      setGpsActive(false);
      setGpsError('Browser geolocation unavailable; live telemetry paused.');
      api.updateMechanicStatus(booking.mechanicId, true, undefined, undefined, undefined, true).catch(() => {});
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsActive(true);
        setGpsError(null);
        const { latitude, longitude, accuracy } = pos.coords;
        api.updateMechanicStatus(booking.mechanicId, true, latitude, longitude, accuracy).catch(() => {});
      },
      (err) => {
        setGpsActive(false);
        setGpsError(err.message || 'GPS signal lost.');
        api.updateMechanicStatus(booking.mechanicId, true, undefined, undefined, undefined, true).catch(() => {});
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [booking?.id, booking?.status]);

  const toggleEquipmentItem = (itemName: string) => {
    setCheckedEquipment(prev =>
      prev.includes(itemName) ? prev.filter(i => i !== itemName) : [...prev, itemName]
    );
  };

  const handleConfirmEquipment = async (acknowledgeMissing: boolean = false) => {
    if (!booking || equipmentSaving) return;
    setEquipmentSaving(true);
    setStatusError(null);
    setRetryStatusAction(null);
    try {
      const res = await api.confirmBookingEquipment(booking.id, checkedEquipment, acknowledgeMissing);
      setBooking(res.booking);
    } catch (err: any) {
      setStatusError(err?.message || 'Please confirm all required equipment items before dispatch.');
      setRetryStatusAction(() => () => handleConfirmEquipment(acknowledgeMissing));
    } finally {
      setEquipmentSaving(false);
    }
  };

  const handleUpdateStatus = async (newStatus: BookingStatus, note?: string) => {
    if (isUpdatingStatus) return;
    setStatusError(null);
    setRetryStatusAction(null);
    if ((newStatus === 'travelling' || newStatus === 'en_route') && booking && !booking.equipmentConfirmed) {
      setStatusError('Please confirm the Pre-Dispatch Equipment Checklist below before going En Route.');
      return;
    }
    setIsUpdatingStatus(true);
    try {
      let lat: number | undefined = undefined;
      let lng: number | undefined = undefined;
      if (navigator.geolocation) {
        try {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 3000, enableHighAccuracy: true });
          });
          lat = pos.coords.latitude;
          lng = pos.coords.longitude;
          setGpsActive(true);
          setGpsError(null);
        } catch {
          // ignore error
        }
      }
      const res = await api.updateBookingStatus(bookingId, newStatus, note, lat, lng, checkedEquipment);
      setBooking(res.booking);
    } catch (err: any) {
      setStatusError(err?.message || 'Unable to update booking status. Please retry.');
      setRetryStatusAction(() => () => handleUpdateStatus(newStatus, note));
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const submitSparePart = async () => {
    if (isAddingPart || !partName || !partPrice) return;
    setIsAddingPart(true);
    setPartError(null);
    try {
      const res = await api.addSparePart(bookingId, {
        name: partName,
        quantity: partQty,
        price: partPrice
      });
      setBooking(res.booking);
      setPartName('');
      setPartPrice(0);
      setPartQty(1);
    } catch (err: any) {
      setPartError(err?.message || 'Failed to add spare part. Please retry.');
    } finally {
      setIsAddingPart(false);
    }
  };

  const handleAddSparePart = async (e: React.FormEvent) => {
    e.preventDefault();
    submitSparePart();
  };

  const submitChargeRequest = async () => {
    if (isRequestingCharge || !chargeDesc || !chargeAmount) return;
    setIsRequestingCharge(true);
    setChargeError(null);
    try {
      const res = await api.requestAdditionalCharge(bookingId, chargeDesc, chargeAmount);
      setBooking(res.booking);
      setChargeDesc('');
      setChargeAmount(0);
      setShowAddCharge(false);
    } catch (err: any) {
      setChargeError(err?.message || 'Failed to send additional charge request. Please retry.');
    } finally {
      setIsRequestingCharge(false);
    }
  };

  const handleRequestCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    submitChargeRequest();
  };

  const handleSaveNotesAndLabour = async () => {
    if (isSavingNotes) return;
    setIsSavingNotes(true);
    setNotesError(null);
    setNotesSavedMsg(null);
    try {
      const res = await api.updatePricing(bookingId, {
        labour: labourCharge,
        workPerformed,
        mechanicDiagnosisNotes: diagnosisNotes
      });
      setBooking(res.booking);
      setNotesSavedMsg('Diagnostic notes and labour charge saved.');
    } catch (err: any) {
      setNotesError(err?.message || 'Failed to save diagnostic notes and labour charge. Please retry.');
    } finally {
      setIsSavingNotes(false);
    }
  };

  if (loading && !booking) {
    return (
      <div className="py-20 text-center text-xs text-[#94A3B8]">Loading job details...</div>
    );
  }

  if (!booking) {
    return (
      <div className="p-6 rounded-3xl bg-[#111A2E] border border-red-500/40 text-center space-y-3 max-w-md mx-auto my-8">
        <AlertTriangle className="w-8 h-8 text-red-400 mx-auto" />
        <h3 className="text-sm font-bold text-white">Could not load job details</h3>
        <p className="text-xs text-red-200">{fetchError || 'Booking not found or unreachable.'}</p>
        <div className="flex items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              fetchJob();
            }}
            className="px-4 py-2 rounded-xl bg-[#FFB51B] text-[#080D1C] font-bold text-xs"
          >
            Retry
          </button>
          <button
            type="button"
            onClick={onBack}
            className="px-4 py-2 rounded-xl bg-[#080D1C] text-[#94A3B8] border border-[#1E2C48] font-semibold text-xs"
          >
            Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12 animate-in fade-in text-left">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-3xl bg-[#111A2E] border border-[#1E2C48] shadow-xl">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-2 rounded-xl bg-[#080D1C] hover:bg-[#1E2C48] text-[#94A3B8] hover:text-[#F1F5F9] transition-colors"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-bold text-[#FFB51B] bg-[#FFB51B]/10 px-2 py-0.5 rounded border border-[#FFB51B]/20">
                {booking.id}
              </span>
              <span className="text-xs uppercase font-bold px-2 py-0.5 rounded bg-[#080D1C] text-[#94A3B8] border border-[#1E2C48] font-heading">
                {booking.status.replace(/_/g, ' ')}
              </span>
              <span className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded border flex items-center gap-1 font-mono ${
                gpsActive
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                  : 'bg-slate-800 border-slate-700 text-slate-400'
              }`}>
                <span className={`w-1.5 h-1.5 rounded-full ${gpsActive ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
                {gpsActive ? 'GPS Live' : 'GPS Standby'}
              </span>
            </div>
            <h2 className="text-lg font-extrabold text-[#F1F5F9] font-heading mt-1">
              {booking.customerName || 'Customer'} • {booking.vehicleInfo?.make || 'Vehicle'} {booking.vehicleInfo?.model || ''}
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <a
            href={booking.mechanicLat && booking.mechanicLng
              ? `https://www.google.com/maps/dir/?api=1&origin=${booking.mechanicLat},${booking.mechanicLng}&destination=${booking.customerLat},${booking.customerLng}`
              : `https://www.google.com/maps/dir/?api=1&destination=${booking.customerLat},${booking.customerLng}`}
            target="_blank"
            rel="noreferrer"
            className="px-3.5 py-2 rounded-xl bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 text-[#38BDF8] border border-[#38BDF8]/40 text-xs font-bold flex items-center gap-1.5 transition-colors"
          >
            <MapPin className="w-3.5 h-3.5 text-[#FFB51B]" />
            <span>Open Google Maps ↗</span>
          </a>

          <button
            onClick={() => onOpenChat(booking.id)}
            className="px-3.5 py-2 rounded-xl bg-[#1E2C48] hover:bg-[#2A3E66] text-[#F1F5F9] border border-[#1E2C48] text-xs font-bold flex items-center gap-1.5 transition-colors"
          >
            <span>Chat</span>
          </button>

          {booking.status !== 'cancelled' && booking.status !== 'payment_completed' && (
            <button
              onClick={() => {
                if (confirm('Cancel this job? The customer will be alerted.')) {
                  handleUpdateStatus('cancelled', 'Cancelled by mechanic due to unforeseen technical constraint');
                }
              }}
              className="px-3 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 text-red-400 border border-red-500/30 text-xs font-bold transition-colors"
            >
              Cancel Job
            </button>
          )}
        </div>
      </div>

      {fetchError && (
        <div className="p-3 rounded-2xl bg-red-950/70 border border-red-500/50 text-red-200 text-xs flex items-center justify-between gap-2">
          <span>⚠️ {fetchError}</span>
          <button
            type="button"
            onClick={fetchJob}
            className="px-3 py-1 rounded-lg bg-red-500 text-white font-bold text-[11px] shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {gpsError && (
        <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>GPS Disconnected: {gpsError} Customer sees your last recorded coordinates until GPS resumes.</span>
        </div>
      )}

      {statusError && (
        <div className="p-3 rounded-2xl bg-red-500/15 border border-red-500/40 text-red-200 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{statusError}</span>
          </div>
          {retryStatusAction && (
            <button
              type="button"
              disabled={isUpdatingStatus || equipmentSaving}
              onClick={retryStatusAction}
              className="px-3 py-1 rounded-lg bg-red-500 hover:bg-red-400 text-white font-bold text-[11px] shrink-0"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* STATUS CONTROLLER BUTTONS (Section 10) */}
      <div className="p-5 rounded-3xl bg-[#111A2E] border border-[#1E2C48] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#FFB51B] font-heading">
            Job Status Progression Workflow
          </h3>
          {!booking.equipmentConfirmed && ['accepted', 'preparing_equipment'].includes(booking.status) && (
            <span className="text-[11px] text-amber-300 font-semibold">
              Confirm equipment checklist below before En Route
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <button
            type="button"
            disabled={
              isUpdatingStatus ||
              !['accepted', 'preparing_equipment'].includes(booking.status) ||
              !booking.equipmentConfirmed
            }
            onClick={() => handleUpdateStatus('travelling', 'Mechanic is en route with confirmed equipment and live telemetry')}
            className={`p-3 rounded-xl border text-xs font-bold transition-all disabled:cursor-not-allowed ${
              ['en_route', 'travelling', 'arrived', 'diagnosis_started', 'in_progress', 'repair_in_progress', 'completed', 'repair_completed', 'payment_completed'].includes(booking.status)
                ? 'bg-[#10B981]/20 border-[#10B981]/40 text-[#10B981]'
                : 'bg-[#080D1C] border-[#1E2C48] hover:border-[#FFB51B] text-[#94A3B8] hover:text-[#F1F5F9] disabled:opacity-50'
            }`}
          >
            1. En Route
          </button>

          <button
            type="button"
            disabled={isUpdatingStatus || !['en_route', 'travelling'].includes(booking.status)}
            onClick={() => handleUpdateStatus('arrived', 'Mechanic has arrived at breakdown site')}
            className={`p-3 rounded-xl border text-xs font-bold transition-all disabled:cursor-not-allowed ${
              ['arrived', 'diagnosis_started', 'in_progress', 'repair_in_progress', 'completed', 'repair_completed', 'payment_completed'].includes(booking.status)
                ? 'bg-[#10B981]/20 border-[#10B981]/40 text-[#10B981]'
                : 'bg-[#080D1C] border-[#1E2C48] hover:border-[#FFB51B] text-[#94A3B8] hover:text-[#F1F5F9] disabled:opacity-50'
            }`}
          >
            2. Arrived on Site
          </button>

          <button
            type="button"
            disabled={isUpdatingStatus || !['arrived', 'diagnosis_started'].includes(booking.status)}
            onClick={() => handleUpdateStatus('repair_in_progress', 'Roadside component replacement & repair in progress')}
            className={`p-3 rounded-xl border text-xs font-bold transition-all disabled:cursor-not-allowed ${
              ['in_progress', 'repair_in_progress', 'completed', 'repair_completed', 'payment_completed'].includes(booking.status)
                ? 'bg-[#10B981]/20 border-[#10B981]/40 text-[#10B981]'
                : 'bg-[#080D1C] border-[#1E2C48] hover:border-[#FFB51B] text-[#94A3B8] hover:text-[#F1F5F9] disabled:opacity-50'
            }`}
          >
            3. In Progress
          </button>

          <button
            type="button"
            disabled={isUpdatingStatus || !['diagnosis_started', 'in_progress', 'repair_in_progress'].includes(booking.status)}
            onClick={() => handleUpdateStatus('repair_completed', 'Roadside repair successfully completed and verified')}
            className={`p-3 rounded-xl border text-xs font-bold transition-all disabled:cursor-not-allowed ${
              ['completed', 'repair_completed', 'payment_completed'].includes(booking.status)
                ? 'bg-[#10B981]/20 border-[#10B981]/40 text-[#10B981]'
                : 'bg-[#FFB51B] hover:bg-[#FFD166] text-[#080D1C] font-extrabold btn-primary-amber disabled:opacity-50'
            }`}
          >
            4. Completed
          </button>
        </div>
      </div>

      {/* Main Grid: Breakdown & Technical Details */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Customer & AI Diagnosis */}
        <div className="lg:col-span-2 space-y-5">
          {/* Customer & Vehicle Info */}
          <div className="p-5 rounded-3xl bg-[#111A2E] border border-[#1E2C48] space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#94A3B8] font-heading">
              Customer & Incident Information
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <span className="text-[#64748B] text-[10px] uppercase font-bold block">Customer Contact</span>
                <p className="font-extrabold text-[#F1F5F9] text-sm mt-0.5 font-heading">{booking.customerName}</p>
                <p className="text-[#FFB51B] font-mono font-medium">{booking.customerPhone}</p>
                <p className="text-[#94A3B8] mt-1">{booking.customerAddress}</p>
              </div>
              <div>
                <span className="text-[#64748B] text-[10px] uppercase font-bold block">Vehicle Specifications</span>
                <p className="font-extrabold text-[#F1F5F9] text-sm mt-0.5 font-heading">{booking.vehicleInfo.make} {booking.vehicleInfo.model}</p>
                <p className="font-mono text-[#38BDF8]">{booking.vehicleInfo.regNo}</p>
                <p className="text-[#94A3B8] mt-1 capitalize">Type: {booking.vehicleInfo.type} • Fuel: {booking.vehicleInfo.fuelType}</p>
              </div>
            </div>

            {/* Reported Problem & AI Assessment */}
            <div className="pt-3 border-t border-[#1E2C48] space-y-2 text-xs">
              <span className="text-[10px] uppercase font-bold text-[#FFB51B] font-heading">
                Customer Problem Description:
              </span>
              <p className="text-[#F1F5F9] bg-[#080D1C] p-3 rounded-xl border border-[#1E2C48]">
                "{booking.problemDescription}"
              </p>

              {booking.mediaUrls && booking.mediaUrls.length > 0 && (
                <div className="pt-2">
                  <span className="text-[10px] text-[#94A3B8] uppercase font-bold block mb-1">Uploaded Photo/Video:</span>
                  <img src={booking.mediaUrls[0]} alt="Breakdown" className="w-48 h-32 object-cover rounded-xl border border-[#1E2C48]" />
                </div>
              )}
            </div>

            {/* Recommended Equipment Checklist (Interactive Pre-Dispatch Confirmation) */}
            <div className="pt-3 border-t border-[#1E2C48] space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] uppercase font-bold text-[#94A3B8] font-heading">
                  Pre-Dispatch Equipment Checklist ({checkedEquipment.length}/{booking.aiDiagnosis?.requiredEquipment?.length || 0} confirmed)
                </span>
                {booking.equipmentConfirmed ? (
                  <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
                    ✓ Equipment Confirmed
                  </span>
                ) : (
                  <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold">
                    Action Required Before Dispatch
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(booking.equipmentChecklist || (booking.aiDiagnosis?.requiredEquipment || []).map(name => ({ name, confirmed: false, availableInInventory: true }))).map((item, i) => {
                  const isChecked = checkedEquipment.includes(item.name);
                  return (
                    <label
                      key={i}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border cursor-pointer transition-colors ${
                        isChecked
                          ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
                          : 'bg-[#080D1C] border-[#1E2C48] text-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleEquipmentItem(item.name)}
                          className="accent-amber-500 rounded"
                        />
                        <span className="text-[11px] font-medium truncate">{item.name}</span>
                      </div>
                      {!item.availableInInventory && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 shrink-0">
                          Not in kit
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>

              {!booking.equipmentConfirmed && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={equipmentSaving}
                    onClick={() => handleConfirmEquipment(false)}
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-extrabold text-[11px] transition-colors"
                  >
                    {equipmentSaving ? 'Confirming...' : 'Confirm Packed Equipment'}
                  </button>
                  {booking.missingEquipment && booking.missingEquipment.length > 0 && (
                    <button
                      type="button"
                      disabled={equipmentSaving}
                      onClick={() => handleConfirmEquipment(true)}
                      className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 font-bold text-[11px]"
                    >
                      Acknowledge Missing & Confirm
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Mechanic Notes & Work Performed Form */}
          <div className="p-5 rounded-3xl bg-[#111A2E] border border-[#1E2C48] space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#94A3B8] font-heading">
              On-Site Inspection & Diagnostic Log
            </h3>
            <div className="space-y-3 text-xs">
              <div>
                <label className="text-[#94A3B8] block mb-1">Mechanic Diagnostic Findings</label>
                <textarea
                  rows={2}
                  value={diagnosisNotes}
                  onChange={(e) => setDiagnosisNotes(e.target.value)}
                  placeholder="e.g. Battery tested 10.2V under cranking load, loose negative ground terminal..."
                  className="w-full px-3 py-2 rounded-xl bg-[#080D1C] border border-[#1E2C48] text-[#F1F5F9] field-input"
                />
              </div>

              <div>
                <label className="text-[#94A3B8] block mb-1">Work Performed / Solution</label>
                <textarea
                  rows={2}
                  value={workPerformed}
                  onChange={(e) => setWorkPerformed(e.target.value)}
                  placeholder="e.g. Cleaned battery post with wire brush, performed jump start booster pack..."
                  className="w-full px-3 py-2 rounded-xl bg-[#080D1C] border border-[#1E2C48] text-[#F1F5F9] field-input"
                />
              </div>

              <div className="flex items-center justify-between pt-1">
                <div className="w-48">
                  <label className="text-[#94A3B8] block mb-1">Labour Charge (₹)</label>
                  <input
                    type="number"
                    value={labourCharge}
                    onChange={(e) => setLabourCharge(Number(e.target.value))}
                    className="w-full px-3 py-1.5 rounded-xl bg-[#080D1C] border border-[#1E2C48] text-[#F1F5F9] font-mono field-input"
                  />
                </div>

                <button
                  type="button"
                  disabled={isSavingNotes}
                  onClick={handleSaveNotesAndLabour}
                  className="px-5 py-2 rounded-xl bg-[#FFB51B] hover:bg-[#FFD166] disabled:opacity-50 font-extrabold text-[#080D1C] text-xs self-end btn-primary-amber"
                >
                  {isSavingNotes ? 'Saving...' : 'Save Log'}
                </button>
              </div>
              {notesError && (
                <div className="p-2.5 rounded-xl bg-red-950/70 border border-red-500/50 text-red-200 text-xs flex items-center justify-between gap-2">
                  <span>{notesError}</span>
                  <button
                    type="button"
                    disabled={isSavingNotes}
                    onClick={handleSaveNotesAndLabour}
                    className="px-2.5 py-1 rounded bg-red-500 text-white font-bold text-[11px]"
                  >
                    Retry
                  </button>
                </div>
              )}
              {notesSavedMsg && (
                <div className="p-2.5 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-emerald-300 text-xs">
                  ✓ {notesSavedMsg}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Spare Parts, Additional Charges & Final Price */}
        <div className="space-y-5">
          {/* Spare Parts Section */}
          <div className="p-5 rounded-3xl bg-[#111A2E] border border-[#1E2C48] space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#FFB51B] font-heading">
              Spare Parts Installed ({booking.spareParts?.length || 0})
            </h3>

            {/* List of parts */}
            <div className="space-y-1.5 max-h-36 overflow-y-auto">
              {booking.spareParts && booking.spareParts.length > 0 ? (
                booking.spareParts.map((p, idx) => (
                  <div key={idx} className="p-2.5 rounded-xl bg-[#080D1C] border border-[#1E2C48] flex justify-between text-xs">
                    <span className="text-[#F1F5F9]">{p.name} (x{p.quantity})</span>
                    <span className="font-mono text-[#FFB51B] font-bold">₹{p.price * p.quantity}</span>
                  </div>
                ))
              ) : (
                <div className="text-[11px] text-[#64748B] text-center py-2">No spare parts added yet.</div>
              )}
            </div>

            {/* Add Part Form */}
            <form onSubmit={handleAddSparePart} className="pt-2 border-t border-[#1E2C48] space-y-2 text-xs">
              <span className="text-[10px] uppercase font-bold text-[#94A3B8] block font-heading">+ Add Spare Part</span>
              <input
                type="text"
                placeholder="Part name (e.g. 15A Blade Fuse, Plug Strip)"
                value={partName}
                onChange={(e) => setPartName(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-[#080D1C] border border-[#1E2C48] text-[#F1F5F9] field-input"
                required
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  placeholder="Qty"
                  value={partQty}
                  onChange={(e) => setPartQty(Number(e.target.value))}
                  className="px-3 py-1.5 rounded-lg bg-[#080D1C] border border-[#1E2C48] text-[#F1F5F9] font-mono field-input"
                  min={1}
                />
                <input
                  type="number"
                  placeholder="Price (₹)"
                  value={partPrice || ''}
                  onChange={(e) => setPartPrice(Number(e.target.value))}
                  className="px-3 py-1.5 rounded-lg bg-[#080D1C] border border-[#1E2C48] text-[#F1F5F9] font-mono field-input"
                  required
                />
              </div>
              {partError && (
                <div className="p-2.5 rounded-lg bg-red-950/70 border border-red-500/50 text-red-200 text-[11px] flex items-center justify-between gap-2">
                  <span>{partError}</span>
                  <button
                    type="button"
                    disabled={isAddingPart}
                    onClick={submitSparePart}
                    className="px-2 py-0.5 rounded bg-red-500 text-white font-bold text-[10px]"
                  >
                    Retry
                  </button>
                </div>
              )}
              <button
                type="submit"
                disabled={isAddingPart}
                className="w-full py-2 rounded-lg bg-[#1E2C48] hover:bg-[#2A3E66] disabled:opacity-50 text-[#FFD166] font-bold transition-colors"
              >
                {isAddingPart ? 'Adding Part...' : 'Add Part to Bill'}
              </button>
            </form>
          </div>

          {/* Additional Charges Requiring Customer Approval (Section 10) */}
          <div className="p-5 rounded-3xl bg-[#111A2E] border border-[#1E2C48] space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#F1F5F9] font-heading">
                Additional Charges
              </h3>
              <button
                onClick={() => setShowAddCharge(!showAddCharge)}
                className="text-xs text-[#FFB51B] hover:text-[#FFD166] font-bold"
              >
                {showAddCharge ? 'Cancel' : '+ Request'}
              </button>
            </div>

            {/* List of additional charges */}
            <div className="space-y-1.5">
              {booking.additionalCharges && booking.additionalCharges.length > 0 ? (
                booking.additionalCharges.map((chg) => (
                  <div key={chg.id} className="p-2.5 rounded-xl bg-[#080D1C] border border-[#1E2C48] text-xs flex justify-between items-center">
                    <div>
                      <div className="text-[#F1F5F9] font-medium">{chg.description}</div>
                      <div className="text-[10px] text-[#94A3B8] font-mono">₹{chg.amount}</div>
                    </div>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                      chg.approvedByCustomer
                        ? 'bg-[#10B981]/20 text-[#10B981] border border-[#10B981]/30'
                        : 'bg-[#FFD166]/20 text-[#FFD166] border border-[#FFD166]/30'
                    }`}>
                      {chg.approvedByCustomer ? 'Approved' : 'Pending Approval'}
                    </span>
                  </div>
                ))
              ) : (
                <div className="text-[11px] text-[#64748B] text-center py-2">No additional charges requested.</div>
              )}
            </div>

            {showAddCharge && (
              <form onSubmit={handleRequestCharge} className="p-3 rounded-xl bg-[#080D1C] border border-[#1E2C48] space-y-2 text-xs">
                <input
                  type="text"
                  placeholder="Charge description (e.g. Broken valve stem replacement)"
                  value={chargeDesc}
                  onChange={(e) => setChargeDesc(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg bg-[#111A2E] border border-[#1E2C48] text-[#F1F5F9] field-input"
                  required
                />
                <input
                  type="number"
                  placeholder="Amount (₹)"
                  value={chargeAmount || ''}
                  onChange={(e) => setChargeAmount(Number(e.target.value))}
                  className="w-full px-3 py-1.5 rounded-lg bg-[#111A2E] border border-[#1E2C48] text-[#F1F5F9] font-mono field-input"
                  required
                />
                {chargeError && (
                  <div className="p-2 rounded-lg bg-red-950/70 border border-red-500/50 text-red-200 text-[11px] flex items-center justify-between gap-2">
                    <span>{chargeError}</span>
                    <button
                      type="button"
                      disabled={isRequestingCharge}
                      onClick={submitChargeRequest}
                      className="px-2 py-0.5 rounded bg-red-500 text-white font-bold text-[10px]"
                    >
                      Retry
                    </button>
                  </div>
                )}
                <button
                  type="submit"
                  disabled={isRequestingCharge}
                  className="w-full py-2 rounded-lg bg-[#FFB51B] hover:bg-[#FFD166] disabled:opacity-50 font-extrabold text-[#080D1C] btn-primary-amber"
                >
                  {isRequestingCharge ? 'Sending Request...' : 'Send for Customer Approval'}
                </button>
              </form>
            )}
          </div>

          {/* Final Bill Summary */}
          <div className="p-5 rounded-3xl bg-[#080D1C] border border-[#1E2C48] space-y-3 text-xs">
            <div className="flex justify-between items-center">
              <span className="text-[#94A3B8] font-bold uppercase tracking-wider text-[11px] font-heading">
                Final Total Bill
              </span>
              <span className="text-xl font-black text-[#FFB51B] font-mono">
                ₹{booking.pricing.total}
              </span>
            </div>

            <div className="space-y-1 text-[#94A3B8] border-t border-[#1E2C48] pt-2">
              <div className="flex justify-between">
                <span>Base Service:</span>
                <span className="font-mono">₹{booking.pricing.baseService}</span>
              </div>
              <div className="flex justify-between">
                <span>Travel Fee:</span>
                <span className="font-mono">₹{booking.pricing.travelCharge}</span>
              </div>
              <div className="flex justify-between">
                <span>Labour:</span>
                <span className="font-mono">₹{booking.pricing.labour}</span>
              </div>
              <div className="flex justify-between">
                <span>Spare Parts:</span>
                <span className="font-mono">₹{booking.pricing.parts}</span>
              </div>
              {booking.pricing.additionalCharges > 0 && (
                <div className="flex justify-between text-[#FFD166]">
                  <span>Approved Add-ons:</span>
                  <span className="font-mono">₹{booking.pricing.additionalCharges}</span>
                </div>
              )}
            </div>

            {(booking.status === 'repair_completed' || booking.status === 'completed') && (
              <div className="p-2.5 rounded-xl bg-[#10B981]/15 border border-[#10B981]/30 text-[#10B981] font-bold text-center font-heading">
                Repair Completed — Waiting for Customer Payment
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
