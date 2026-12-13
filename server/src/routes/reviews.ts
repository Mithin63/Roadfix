import { Router, Response } from 'express';
import { db } from '../services/db';
import { Review } from '../types';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth';

const router = Router();

// Get reviews
router.get('/', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const { mechanicId } = req.query;
  if (mechanicId) {
    const reviews = db.getReviewsByMechanic(mechanicId as string);
    return res.json({ success: true, reviews });
  }

  const reviews = db.getAllReviews();
  res.json({ success: true, reviews });
});

// Submit review (booking customer or admin)
router.post('/', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const {
    bookingId,
    customerId: bodyCustomerId,
    mechanicId,
    overallRating,
    responseTimeRating,
    professionalismRating,
    repairQualityRating,
    pricingTransparencyRating,
    comment
  } = req.body;

  if (!bookingId || !mechanicId || !overallRating) {
    return res.status(400).json({ success: false, message: 'Missing required review fields' });
  }

  const booking = db.getBooking(bookingId);
  if (booking && caller.role !== 'admin' && booking.customerId !== caller.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Only the booking customer can submit a review.' });
  }

  if (bodyCustomerId && bodyCustomerId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden: Cannot submit a review as another customer.' });
  }

  const customerId = caller.role === 'admin' && bodyCustomerId ? bodyCustomerId : caller.id;
  const customer = db.getUser(customerId);

  const review: Review = {
    id: `rev-${Date.now()}`,
    bookingId,
    customerId,
    customerName: customer?.name || 'Customer',
    customerAvatar: customer?.avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=200&q=80',
    mechanicId,
    overallRating: Number(overallRating),
    responseTimeRating: Number(responseTimeRating) || Number(overallRating),
    professionalismRating: Number(professionalismRating) || Number(overallRating),
    repairQualityRating: Number(repairQualityRating) || Number(overallRating),
    pricingTransparencyRating: Number(pricingTransparencyRating) || Number(overallRating),
    comment: comment || 'Service completed successfully.',
    createdAt: new Date().toISOString()
  };

  db.addReview(review);

  // Notify mechanic
  db.addNotification({
    id: `notif-${Date.now()}-rev`,
    userId: mechanicId,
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
