import { Router, Response } from 'express';
import { db, computeInvoiceTotals, DatabasePersistenceError } from '../services/db';
import { Payment } from '../types';
import { authenticateToken, requireRole, AuthenticatedRequest } from '../middleware/auth';

const router = Router();

// Get authoritative payment quote (subtotal, 18% GST, total) for a booking
router.get('/quote/:bookingId', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const { bookingId } = req.params;
  const caller = req.user!;
  const booking = db.getBooking(bookingId);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }
  if (caller.role !== 'admin' && booking.customerId !== caller.id && booking.mechanicId !== caller.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Not authorized to view this payment quote.' });
  }
  const totals = computeInvoiceTotals(booking.pricing);
  res.json({ success: true, bookingId, ...totals });
});

// Process payment (booking customer or admin; backend is source of truth for GST-inclusive total)
router.post('/process', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const { bookingId, customerId: bodyCustomerId, amount, method, upiId, cardLast4 } = req.body;

  if (!bookingId || !method) {
    return res.status(400).json({ success: false, message: 'bookingId and payment method are required.' });
  }

  if (!['upi', 'card', 'wallet', 'cash'].includes(method)) {
    return res.status(400).json({ success: false, message: 'Invalid payment method.' });
  }

  const booking = db.getBooking(bookingId);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }

  if (caller.role !== 'admin' && booking.customerId !== caller.id) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: You can only pay for your own booking.'
    });
  }

  if (bodyCustomerId && bodyCustomerId !== booking.customerId && caller.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Customer ID mismatch.'
    });
  }

  if (booking.status === 'cancelled') {
    return res.status(400).json({ success: false, message: 'Cannot process payment for a cancelled booking.' });
  }

  if (booking.status === 'payment_completed' || db.hasSuccessfulPaymentForBooking(bookingId)) {
    return res.status(409).json({
      success: false,
      code: 'DUPLICATE_PAYMENT',
      message: 'Payment has already been completed for this booking.'
    });
  }

  if (!['completed', 'repair_completed'].includes(booking.status)) {
    return res.status(400).json({
      success: false,
      code: 'BOOKING_NOT_COMPLETED',
      message: `Payment is only allowed after repair completion (current status: '${booking.status}').`
    });
  }

  const totals = computeInvoiceTotals(booking.pricing);

  // Reject any client-modified payment amount that disagrees with the authoritative GST-inclusive total
  if (amount !== undefined) {
    const submitted = Number(amount);
    if (!Number.isFinite(submitted) || Math.abs(submitted - totals.total) > 0) {
      return res.status(400).json({
        success: false,
        code: 'AMOUNT_MISMATCH',
        message: `Payment amount mismatch: expected GST-inclusive total ₹${totals.total} (subtotal ₹${totals.subtotal} + 18% GST ₹${totals.tax}), received ₹${amount}.`,
        expectedTotal: totals.total,
        subtotal: totals.subtotal,
        tax: totals.tax
      });
    }
  }

  const effectiveCustomerId = booking.customerId;
  const paymentId = `pay_${Date.now()}`;
  const txRef = `RR-TXN-${Math.floor(100000 + Math.random() * 900000)}`;

  const payment: Payment = {
    id: paymentId,
    bookingId,
    customerId: effectiveCustomerId,
    mechanicId: booking.mechanicId,
    amount: totals.total,
    method,
    upiId,
    cardLast4,
    transactionRef: txRef,
    status: 'success',
    paidAt: new Date().toISOString()
  };

  try {
    await db.createPayment(payment);
  } catch (err: any) {
    if (err instanceof DatabasePersistenceError) {
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
    return res.status(409).json({ success: false, message: err?.message || 'Unable to process payment.' });
  }

  const invoice = db.getInvoiceByBookingId(bookingId);

  db.addNotification({
    id: `notif-${Date.now()}-c-pay`,
    userId: effectiveCustomerId,
    title: 'Payment Successful! 💳',
    message: `Payment of ₹${totals.total} (incl. 18% GST) for booking ${bookingId} was successful via ${method.toUpperCase()}. Invoice generated.`,
    type: 'success',
    bookingId,
    read: false,
    createdAt: new Date().toISOString()
  });

  db.addNotification({
    id: `notif-${Date.now()}-m-pay`,
    userId: booking.mechanicId,
    title: 'Customer Payment Received! 💰',
    message: `₹${totals.total} has been collected for booking ${bookingId}. Added to your earnings.`,
    type: 'success',
    bookingId,
    read: false,
    createdAt: new Date().toISOString()
  });

  res.json({
    success: true,
    payment,
    invoice
  });
});

// Get invoice by booking ID (booking participants or admin)
router.get('/invoice/:bookingId', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const { bookingId } = req.params;
  const caller = req.user!;
  const booking = db.getBooking(bookingId);

  if (booking && caller.role !== 'admin' && booking.customerId !== caller.id && booking.mechanicId !== caller.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Not authorized to view this invoice.' });
  }

  const invoice = db.getInvoiceByBookingId(bookingId);
  if (!invoice) {
    return res.status(404).json({ success: false, message: 'Invoice not found for this booking' });
  }

  if (caller.role !== 'admin' && invoice.customerId !== caller.id && invoice.mechanicId !== caller.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Not authorized to view this invoice.' });
  }

  res.json({ success: true, invoice });
});

// Get all invoices (admin only)
router.get('/invoices', authenticateToken, requireRole(['admin']), (_req: AuthenticatedRequest, res: Response) => {
  const invoices = db.getAllInvoices();
  res.json({ success: true, invoices });
});

export default router;
