import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { Booking, Complaint } from '../../types';
import { ComplaintModal } from './ComplaintModal';
import {
  Clock,
  Car,
  FileText,
  Star,
  ChevronRight,
  Wrench,
  CheckCircle2,
  Calendar,
  DollarSign,
  AlertTriangle,
  AlertCircle
} from 'lucide-react';

interface RepairHistoryViewProps {
  onViewInvoice: (bookingId: string) => void;
  onRateBooking: (bookingId: string, mechanicId?: string) => void;
  onBack?: () => void;
}

export const RepairHistoryView: React.FC<RepairHistoryViewProps> = ({
  onViewInvoice,
  onRateBooking,
  onBack
}) => {
  const { user } = useAuth();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedRecord, setSelectedRecord] = useState<Booking | null>(null);
  const [complaintBooking, setComplaintBooking] = useState<Booking | null>(null);

  const loadHistory = async () => {
    if (!user) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [bookingsRes, complaintsRes] = await Promise.all([
        api.getBookings({ customerId: user.id }),
        api.getMyComplaints()
      ]);
      const list = bookingsRes.bookings || [];
      setBookings(list);
      setComplaints(complaintsRes.complaints || []);
      if (list.length > 0 && !selectedRecord) {
        setSelectedRecord(list[0]);
      }
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load repair history and complaints.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHistory();
  }, [user]);

  return (
    <div className="space-y-6 pb-12 animate-in fade-in text-left">
      {/* Top Back Navigation */}
      {onBack && (
        <div>
          <button
            onClick={onBack}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#111A2E] hover:bg-[#1E2C48] text-slate-300 hover:text-white border border-[#1E2C48] text-xs font-bold transition-all shadow-md active:scale-95"
          >
            <span>← Back to Dashboard</span>
          </button>
        </div>
      )}

      <div>
        <h2 className="text-xl sm:text-2xl font-black text-slate-100 font-heading tracking-tight">Roadside Repair History</h2>
        <p className="text-xs text-slate-400">Complete record of roadside assistance incidents, digital invoices, and technician ratings</p>
      </div>

      {loadError && (
        <div className="p-4 rounded-2xl bg-red-950/60 border border-red-500/40 text-red-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={loadHistory}
            className="px-3 py-1.5 rounded-lg bg-red-500 text-white font-bold text-[11px] shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="py-16 text-center text-xs text-slate-400 font-medium">Loading repair records telemetry...</div>
      ) : bookings.length === 0 ? (
        <div className="p-12 text-center text-xs text-slate-400 bg-[#111A2E] rounded-3xl border border-[#1E2C48]">
          No previous roadside service records found.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* List of records */}
          <div className="space-y-3 lg:col-span-1 max-h-[600px] overflow-y-auto pr-1">
            {bookings.map((b) => {
              const isSelected = selectedRecord?.id === b.id;
              return (
                <div
                  key={b.id}
                  onClick={() => setSelectedRecord(b)}
                  className={`p-4 rounded-2xl cursor-pointer border transition-all text-left space-y-2.5 ${
                    isSelected
                      ? 'bg-[#FFB51B]/15 border-[#FFB51B] shadow-[0_0_20px_rgba(255,181,27,0.15)]'
                      : 'bg-[#111A2E] border-[#1E2C48] hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] font-bold text-[#FFB51B]">
                      {b.id}
                    </span>
                    <span className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded border ${
                      b.status === 'payment_completed' ? 'bg-[#10B981]/20 text-[#10B981] border-[#10B981]/30' : 'bg-slate-800 text-slate-300 border-slate-700'
                    }`}>
                      {b.status.replace(/_/g, ' ')}
                    </span>
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-slate-100 capitalize font-heading">
                      {b.problemType.replace(/_/g, ' ')}
                    </h4>
                    <p className="text-[11px] text-slate-400">
                      {b.vehicleInfo.make} {b.vehicleInfo.model} ({b.vehicleInfo.regNo})
                    </p>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-2 border-t border-[#1E2C48]">
                    <span className="text-slate-400 font-mono text-[11px]">
                      {new Date(b.createdAt).toLocaleDateString()}
                    </span>
                    <span className="font-black text-[#FFB51B] font-mono">
                      ₹{b.pricing.total}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Record Details View */}
          <div className="lg:col-span-2">
            {selectedRecord ? (
              <div className="p-6 rounded-3xl bg-[#111A2E] border border-[#1E2C48] space-y-5 shadow-2xl">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#1E2C48] pb-4">
                  <div>
                    <span className="text-xs font-mono font-bold text-[#FFB51B] bg-[#FFB51B]/10 border border-[#FFB51B]/20 px-2 py-0.5 rounded">
                      {selectedRecord.id}
                    </span>
                    <h3 className="text-lg font-black text-slate-100 mt-1.5 capitalize font-heading">
                      {selectedRecord.problemType.replace(/_/g, ' ')}
                    </h3>
                    <p className="text-xs text-slate-400">
                      Incident Date: {new Date(selectedRecord.createdAt).toLocaleString()}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => onViewInvoice(selectedRecord.id)}
                      className="px-3.5 py-2 rounded-xl bg-[#080D1C] hover:bg-[#17233D] text-xs font-bold text-slate-200 border border-[#1E2C48] flex items-center gap-1.5 transition-all active:scale-95"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#38BDF8]" />
                      View Invoice
                    </button>
                    {selectedRecord.status === 'payment_completed' && (
                      <button
                        onClick={() => onRateBooking(selectedRecord.id, selectedRecord.mechanicId)}
                        className="px-3.5 py-2 rounded-xl bg-[#FFB51B] hover:bg-[#FFD166] text-xs font-bold text-[#080D1C] flex items-center gap-1.5 transition-all shadow-[0_0_15px_rgba(255,181,27,0.3)] active:scale-95"
                      >
                        <Star className="w-3.5 h-3.5 fill-[#080D1C]" />
                        Rate
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setComplaintBooking(selectedRecord)}
                      className="px-3.5 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 text-xs font-bold text-red-400 border border-red-500/30 flex items-center gap-1.5 transition-all active:scale-95"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      File Complaint
                    </button>
                  </div>
                </div>

                {/* Details Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="p-4 rounded-2xl bg-[#080D1C] border border-[#1E2C48] space-y-2">
                    <span className="text-[10px] text-slate-500 uppercase font-bold tracking-wider block">
                      Vehicle & Telematics
                    </span>
                    <p className="font-bold text-slate-100 text-sm font-heading">
                      {selectedRecord.vehicleInfo.make} {selectedRecord.vehicleInfo.model}
                    </p>
                    <p className="font-mono text-[#38BDF8]">{selectedRecord.vehicleInfo.regNo}</p>
                    <p className="text-slate-400">{selectedRecord.customerAddress}</p>
                  </div>

                  <div className="p-4 rounded-2xl bg-[#080D1C] border border-[#1E2C48] space-y-2">
                    <span className="text-[10px] text-slate-500 uppercase font-bold tracking-wider block">
                      Assigned Mechanic
                    </span>
                    <div className="flex items-center gap-2.5">
                      <img
                        src={selectedRecord.mechanicAvatar || 'https://images.unsplash.com/photo-1622253692010-333f2da6031d?auto=format&fit=crop&w=200&q=80'}
                        alt="Mechanic"
                        className="w-9 h-9 rounded-xl object-cover ring-1 ring-[#1E2C48]"
                      />
                      <div>
                        <p className="font-bold text-slate-100 font-heading">{selectedRecord.mechanicName || 'Certified Mechanic'}</p>
                        <p className="text-slate-400 font-mono text-[11px]">{selectedRecord.mechanicPhone || '+91 98205 77112'}</p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Work & Diagnosis */}
                <div className="p-4 rounded-2xl bg-[#080D1C] border border-[#1E2C48] space-y-2 text-xs">
                  <span className="text-[10px] text-slate-500 uppercase font-bold tracking-wider block">
                    Technical Work Performed
                  </span>
                  <p className="text-slate-200">
                    {selectedRecord.workPerformed || selectedRecord.aiDiagnosis.recommendedService}
                  </p>
                  {selectedRecord.mechanicDiagnosisNotes && (
                    <p className="text-slate-400 italic">
                      Mechanic Note: "{selectedRecord.mechanicDiagnosisNotes}"
                    </p>
                  )}
                </div>

                {/* Spare parts used */}
                {selectedRecord.spareParts && selectedRecord.spareParts.length > 0 && (
                  <div className="space-y-2 text-xs">
                    <span className="text-[10px] text-slate-500 uppercase font-bold tracking-wider block">
                      Spare Parts Replaced
                    </span>
                    <div className="border border-[#1E2C48] rounded-2xl overflow-hidden divide-y divide-[#1E2C48]">
                      {selectedRecord.spareParts.map((p, idx) => (
                        <div key={idx} className="p-3 flex justify-between bg-[#080D1C]/80">
                          <span className="text-slate-300">{p.name} (x{p.quantity})</span>
                          <span className="font-mono text-[#FFB51B] font-bold">₹{p.price * p.quantity}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Cost Breakdown */}
                <div className="p-4 rounded-2xl bg-[#080D1C] border border-[#1E2C48] space-y-2 text-xs">
                  <span className="text-[10px] text-slate-500 uppercase font-bold tracking-wider block mb-2">
                    Settled Cost Breakdown
                  </span>
                  <div className="flex justify-between text-slate-400">
                    <span>Base Service Callout:</span>
                    <span className="font-mono text-slate-300">₹{selectedRecord.pricing.baseService}</span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>Travel & Dispatch:</span>
                    <span className="font-mono text-slate-300">₹{selectedRecord.pricing.travelCharge}</span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>Technical Labour:</span>
                    <span className="font-mono text-slate-300">₹{selectedRecord.pricing.labour}</span>
                  </div>
                  {selectedRecord.pricing.parts > 0 && (
                    <div className="flex justify-between text-slate-400">
                      <span>Spare Parts:</span>
                      <span className="font-mono text-slate-300">₹{selectedRecord.pricing.parts}</span>
                    </div>
                  )}
                  <div className="pt-2.5 border-t border-[#1E2C48] flex justify-between font-black text-sm text-slate-100">
                    <span>Total Settled Bill:</span>
                    <span className="text-[#FFB51B] font-mono text-base font-extrabold">₹{selectedRecord.pricing.total}</span>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Submitted Complaints & Resolution Status */}
      <div className="p-6 rounded-3xl bg-[#111A2E] border border-[#1E2C48] space-y-4 shadow-xl">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-slate-100 font-heading flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              <span>Submitted Complaints & Resolution Status</span>
            </h3>
            <p className="text-xs text-slate-400">
              Track your service complaints, category, submission date, and administrator resolution notes.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400">{complaints.length} total</span>
        </div>

        {complaints.length === 0 ? (
          <div className="p-6 rounded-2xl bg-[#080D1C] border border-[#1E2C48] text-center text-xs text-slate-400">
            No complaints submitted. Select any booking above and click &ldquo;File Complaint&rdquo; if you need support.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {complaints.map((c) => (
              <div key={c.id} className="p-4 rounded-2xl bg-[#080D1C] border border-[#1E2C48] space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-[#FFB51B]">{c.bookingId}</span>
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-bold uppercase">
                      {(c.category || c.issueType || c.reason || 'other').replace(/_/g, ' ')}
                    </span>
                  </div>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase border ${
                    c.status === 'resolved'
                      ? 'bg-[#10B981]/20 text-[#10B981] border-[#10B981]/30'
                      : c.status === 'investigating'
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                      : c.status === 'dismissed'
                      ? 'bg-slate-700/40 text-slate-400 border-slate-600'
                      : 'bg-red-500/20 text-red-400 border-red-500/30'
                  }`}>
                    {c.status}
                  </span>
                </div>
                <p className="text-slate-200">&ldquo;{c.description}&rdquo;</p>
                <div className="text-[11px] text-slate-400 font-mono">
                  Submitted: {new Date(c.createdAt).toLocaleString()} • Mechanic: {c.mechanicName}
                </div>
                {c.resolutionNote && (
                  <div className="p-2.5 rounded-xl bg-emerald-950/30 border border-emerald-500/30 text-emerald-200 text-[11px]">
                    <strong>Admin Note:</strong> {c.resolutionNote}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <ComplaintModal
        bookingId={complaintBooking?.id || ''}
        mechanicName={complaintBooking?.mechanicName}
        isOpen={Boolean(complaintBooking)}
        onClose={() => setComplaintBooking(null)}
        onComplaintSubmitted={(comp) => {
          setComplaints(prev => [comp, ...prev]);
        }}
      />
    </div>
  );
};
