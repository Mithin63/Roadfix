import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';
import { Complaint, ComplaintCategory } from '../../types';
import { X, AlertTriangle, CheckCircle2, AlertCircle } from 'lucide-react';

interface ComplaintModalProps {
  bookingId: string;
  mechanicName?: string;
  isOpen: boolean;
  onClose: () => void;
  onComplaintSubmitted?: (complaint: Complaint) => void;
}

const COMPLAINT_CATEGORIES: Array<{ value: ComplaintCategory; label: string }> = [
  { value: 'overcharging', label: 'Overcharging / Billing Issue' },
  { value: 'delay', label: 'Excessive Delay / No-Show' },
  { value: 'poor_repair', label: 'Incomplete or Poor Repair' },
  { value: 'bad_behaviour', label: 'Unprofessional Behaviour' },
  { value: 'safety_concern', label: 'Safety Concern' },
  { value: 'other', label: 'Other Issue' }
];

export const ComplaintModal: React.FC<ComplaintModalProps> = ({
  bookingId,
  mechanicName,
  isOpen,
  onClose,
  onComplaintSubmitted
}) => {
  const [category, setCategory] = useState<ComplaintCategory>('poor_repair');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedComplaint, setSubmittedComplaint] = useState<Complaint | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      setSubmittedComplaint(null);
      setErrorMsg(null);
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen, bookingId]);

  if (!isOpen || !bookingId) return null;

  const submitComplaint = async () => {
    if (isSubmitting) return;
    if (description.trim().length < 5) {
      setErrorMsg('Please describe the issue in at least 5 characters.');
      return;
    }

    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      const selectedLabel = COMPLAINT_CATEGORIES.find(c => c.value === category)?.label || category;
      const res = await api.submitComplaint({
        bookingId,
        category,
        reason: selectedLabel,
        description: description.trim()
      });
      setSubmittedComplaint(res.complaint);
      setDescription('');
      if (onComplaintSubmitted) {
        onComplaintSubmitted(res.complaint);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to submit complaint. Please check your connection and retry.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitComplaint();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#080D1C]/80 backdrop-blur-md">
      <div className="w-full max-w-md bg-[#111A2E] border border-[#1E2C48] rounded-3xl shadow-2xl p-6 text-left space-y-4 animate-in zoom-in-95">
        <div className="flex items-center justify-between pb-3 border-b border-[#1E2C48]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-[#F1F5F9] font-heading">
                Report Service Complaint
              </h3>
              <p className="text-[11px] text-[#94A3B8]">
                Booking <span className="font-mono text-[#FFB51B]">{bookingId}</span>
                {mechanicName ? ` • ${mechanicName}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#1E2C48] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {submittedComplaint ? (
          <div className="py-6 text-center space-y-3 animate-in fade-in">
            <CheckCircle2 className="w-12 h-12 text-[#10B981] mx-auto" />
            <h4 className="text-base font-extrabold text-[#F1F5F9] font-heading">
              Complaint Submitted
            </h4>
            <p className="text-xs text-[#94A3B8]">
              Reference <span className="font-mono text-[#FFB51B]">{submittedComplaint.id}</span> logged on{' '}
              {new Date(submittedComplaint.createdAt).toLocaleString()}. Our operations team will review it shortly.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-2 px-6 py-2 rounded-xl bg-[#FFB51B] hover:bg-[#FFD166] text-[#080D1C] font-extrabold text-xs"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {errorMsg && (
              <div className="p-3 rounded-xl bg-red-950/70 border border-red-500/50 text-red-200 text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={submitComplaint}
                  className="px-2.5 py-1 rounded bg-red-500 text-white font-bold text-[10px] shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            <div>
              <label className="text-xs text-[#94A3B8] block mb-1 font-semibold">
                Complaint Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ComplaintCategory)}
                className="w-full px-3 py-2.5 rounded-xl bg-[#080D1C] border border-[#1E2C48] text-xs text-[#F1F5F9] focus:outline-none focus:border-[#FFB51B]"
              >
                {COMPLAINT_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs text-[#94A3B8] block mb-1 font-semibold">
                Describe What Happened
              </label>
              <textarea
                rows={4}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Provide details about billing discrepancy, delay, repair quality, or conduct..."
                className="w-full px-3 py-2 rounded-xl bg-[#080D1C] border border-[#1E2C48] text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#FFB51B]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1E2C48]">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-[#080D1C] hover:bg-[#1E2C48] text-[#94A3B8] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-extrabold text-xs flex items-center gap-2"
              >
                {isSubmitting ? 'Submitting...' : 'Submit Complaint'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
