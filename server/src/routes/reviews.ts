import { Router, Response } from 'express';
import { db, DatabasePersistenceError } from '../services/db';
import { Review } from '../types';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth';

const router = Router();

function isValidRating(val: unknown): boolean {
  const n = Number(val);
  return Number.isFinite(n) && n >= 1 && n <= 5;
}

// Get reviews
router.get('/', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const { mechanicId, bookingId } = req.query;
  if (bookingId) {
    const rev = db.getReviewByBookingId(bookingId as string);
    return res.json({ success: true, review: rev || null });
  }
  if (mechanicId) {
    const reviews = db.getReviewsByMechanic(mechanicId as string);
    return res.json({ success: true, reviews });
  }

  const reviews = db.getAllReviews();
  res.json({ success: true, reviews });
});

// Submit review (booking customer or admin, strictly completed booking, 1 review per booking)
router.post('/', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const {
    bookingId,
    customerId: bodyCustomerId,
    mechanicId: bodyMechanicId,
    overallRating,
    responseTimeRating,
    professionalismRating,
    repairQualityRating,
    pricingTransparencyRating,
    comment
  } = req.body;

  if (!bookingId || overallRating === undefined) {
    return res.status(400).json({ success: false, message: 'bookingId and overallRating are required.' });
  }

  // Validate all provided ratings are in [1, 5]
  const ratingsToCheck = [
    overallRating,
    responseTimeRating,
    professionalismRating,
    repairQualityRating,
    pricingTransparencyRating
  ].filter(v => v !== undefined);

  if (ratingsToCheck.some(r => !isValidRating(r))) {
    return res.status(400).json({
      success: false,
      message: 'All ratings must be valid numbers between 1 and 5.'
    });
  }

  const booking = db.getBooking(bookingId);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found.' });
  }

  if (caller.role !== 'admin' && booking.customerId !== caller.id) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Only the booking customer can submit a review.'
    });
  }

  if (bodyCustomerId && bodyCustomerId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Cannot submit a review as another customer.'
    });
  }

  if (!['completed', 'repair_completed', 'payment_completed'].includes(booking.status)) {
    return res.status(400).json({
      success: false,
      message: `Reviews can only be submitted after repair completion (current status: '${booking.status}').`
    });
  }

  if (bodyMechanicId && bodyMechanicId !== booking.mechanicId) {
    return res.status(400).json({
      success: false,
      message: 'Submitted mechanicId does not match the mechanic assigned to this booking.'
    });
  }

  if (db.getReviewByBookingId(bookingId)) {
    return res.status(409).json({
      success: false,
      code: 'DUPLICATE_REVIEW',
      message: 'A review has already been submitted for this booking.'
    });
  }

  const resolvedMechanicId = booking.mechanicId;
  const customerId = booking.customerId;
  const customer = db.getUser(customerId);

  const review: Review = {
    id: `rev-${Date.now()}`,
    bookingId,
    customerId,
    customerName: customer?.name || booking.customerName || 'Customer',
    customerAvatar: customer?.avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=200&q=80',
    mechanicId: resolvedMechanicId,
    overallRating: Number(overallRating),
    responseTimeRating: responseTimeRating !== undefined ? Number(responseTimeRating) : Number(overallRating),
    professionalismRating: professionalismRating !== undefined ? Number(professionalismRating) : Number(overallRating),
    repairQualityRating: repairQualityRating !== undefined ? Number(repairQualityRating) : Number(overallRating),
    pricingTransparencyRating: pricingTransparencyRating !== undefined ? Number(pricingTransparencyRating) : Number(overallRating),
    comment: comment || 'Service completed successfully.',
    createdAt: new Date().toISOString()
  };

  try {
    await db.addReview(review);
  } catch (err: any) {
    if (err instanceof DatabasePersistenceError) {
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
    return res.status(409).json({ success: false, message: err?.message || 'Unable to save review.' });
  }

  db.addNotification({
    id: `notif-${Date.now()}-rev`,
    userId: resolvedMechanicId,
    title: 'New Service Rating Received! ⭐',
    message: `${review.customerName} gave you a ${overallRating}-star rating: "${review.comment}"`,
    type: 'success',
    bookingId,
    read: false,
    createdAt: new Date().toISOString()
  });

  res.status(201).json({ success: true, review });
});

export default router;
