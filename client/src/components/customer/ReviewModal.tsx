import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { Star, X, CheckCircle2, AlertCircle } from 'lucide-react';

interface ReviewModalProps {
  bookingId: string;
  mechanicId?: string;
  isOpen: boolean;
  onClose: () => void;
  onReviewSubmitted?: () => void;
}

export const ReviewModal: React.FC<ReviewModalProps> = ({
  bookingId,
  mechanicId,
  isOpen,
  onClose,
  onReviewSubmitted
}) => {
  const { user } = useAuth();
  const [resolvedMechanicId, setResolvedMechanicId] = useState<string | undefined>(mechanicId);
  const [mechanicName, setMechanicName] = useState<string | undefined>(undefined);
  const [overallRating, setOverallRating] = useState(5);
  const [responseTimeRating, setResponseTimeRating] = useState(5);
  const [professionalismRating, setProfessionalismRating] = useState(5);
  const [repairQualityRating, setRepairQualityRating] = useState(5);
  const [pricingTransparencyRating, setPricingTransparencyRating] = useState(5);
  const [comment, setComment] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadWarning, setLoadWarning] = useState<string | null>(null);

  const loadBookingInfo = () => {
    if (!bookingId) return;
    setLoadWarning(null);
    api.getBooking(bookingId)
      .then(res => {
        if (res?.booking?.mechanicId) {
          setResolvedMechanicId(res.booking.mechanicId);
          setMechanicName(res.booking.mechanicName);
        }
      })
      .catch((err: any) => {
        setLoadWarning(err?.message || 'Unable to verify mechanic details over network; you can retry or submit directly.');
      });
  };

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      setSubmitted(false);
      setErrorMsg(null);
      setLoadWarning(null);
      setResolvedMechanicId(mechanicId);
      setMechanicName(undefined);
      loadBookingInfo();
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen, bookingId, mechanicId]);

  if (!isOpen || !bookingId) return null;

  const submitReview = async () => {
    if (isSubmitting || !user) return;
    setErrorMsg(null);
    setIsSubmitting(true);

    try {
      await api.addReview({
        bookingId,
        customerId: user.id,
        ...(resolvedMechanicId ? { mechanicId: resolvedMechanicId } : {}),
        overallRating,
        responseTimeRating,
        professionalismRating,
        repairQualityRating,
        pricingTransparencyRating,
        comment: comment || 'Excellent and transparent roadside service!'
      });

      setSubmitted(true);
      if (onReviewSubmitted) onReviewSubmitted();
      setTimeout(() => {
        onClose();
      }, 1800);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not submit review. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    submitReview();
  };

  const StarRatingInput = ({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) => (
    <div className="flex items-center justify-between py-1.5 border-b border-slate-800/60">
      <span className="text-xs text-slate-300 font-medium">{label}</span>
      <div className="flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            onClick={() => onChange(star)}
            className="p-1 hover:scale-125 transition-transform"
          >
            <Star
              className={`w-4 h-4 ${
                star <= value
                  ? 'text-amber-400 fill-amber-400'
                  : 'text-slate-600'
              }`}
            />
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#080D1C]/80 backdrop-blur-md">
      <div className="w-full max-w-md bg-[#111A2E] border border-[#1E2C48] rounded-3xl shadow-2xl p-6 text-left space-y-4 animate-in zoom-in-95">
        <div className="flex items-center justify-between pb-3 border-b border-[#1E2C48]">
          <div>
            <h3 className="text-base font-extrabold text-[#F1F5F9] font-heading">
              Rate & Review {mechanicName || 'Mechanic'}
            </h3>
            <p className="text-[11px] text-[#94A3B8]">
              Booking {bookingId} • Help the community with your feedback
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#1E2C48] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {submitted ? (
          <div className="py-8 text-center space-y-2 animate-in fade-in">
            <CheckCircle2 className="w-12 h-12 text-[#10B981] mx-auto animate-checkmark-pop" />
            <h4 className="text-base font-extrabold text-[#F1F5F9] font-heading">Thank You for Your Review!</h4>
            <p className="text-xs text-[#94A3B8]">Your rating has been published to the mechanic profile.</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {loadWarning && (
              <div className="p-2.5 rounded-xl bg-amber-950/60 border border-amber-500/40 text-amber-200 text-[11px] flex items-center justify-between gap-2">
                <span>{loadWarning}</span>
                <button
                  type="button"
                  onClick={loadBookingInfo}
                  className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 font-bold text-[10px] shrink-0"
                >
                  Retry
                </button>
              </div>
            )}
            {errorMsg && (
              <div className="p-3 rounded-xl bg-red-950/70 border border-red-500/50 text-red-200 text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={submitReview}
                  className="px-3 py-1 rounded-lg bg-red-500 hover:bg-red-400 text-white font-bold text-[11px] shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="space-y-1">
              <StarRatingInput
                label="Overall Service Experience"
                value={overallRating}
                onChange={setOverallRating}
              />
              <StarRatingInput
                label="Response Time & Arrival"
                value={responseTimeRating}
                onChange={setResponseTimeRating}
              />
              <StarRatingInput
                label="Professionalism & Attitude"
                value={professionalismRating}
                onChange={setProfessionalismRating}
              />
              <StarRatingInput
                label="Repair & Diagnostics Quality"
                value={repairQualityRating}
                onChange={setRepairQualityRating}
              />
              <StarRatingInput
                label="Pricing Transparency"
                value={pricingTransparencyRating}
                onChange={setPricingTransparencyRating}
              />
            </div>

            <div>
              <label className="text-xs text-[#94A3B8] block mb-1 font-medium">Written Review</label>
              <textarea
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Share your experience (e.g. fast arrival, clear explanation of parts, respectful demeanor)..."
                className="w-full px-3 py-2 rounded-xl bg-[#080D1C] border border-[#1E2C48] text-xs text-[#F1F5F9] placeholder-[#64748B] field-input"
              />
            </div>

            <button
              disabled={isSubmitting}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#FFB51B] hover:bg-[#FFD166] text-[#080D1C] font-extrabold text-xs shadow-lg shadow-[#FFB51B]/20 btn-primary-amber btn-auto flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <>
                  <div className="w-4 h-4 border-2 border-[#080D1C] border-t-transparent rounded-full animate-spin shrink-0" />
                  <span>Submitting Feedback...</span>
                </>
              ) : (
                'Submit Service Rating'
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
