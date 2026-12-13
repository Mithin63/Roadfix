import { Router, Response } from 'express';
import { db } from '../services/db';
import { Payment } from '../types';
import { authenticateToken, requireRole, AuthenticatedRequest } from '../middleware/auth';

const router = Router();

// Process payment (booking customer or admin)
router.post('/process', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const { bookingId, customerId: bodyCustomerId, amount, method, upiId, cardLast4 } = req.body;

  if (!bookingId || !amount || !method) {
    return res.status(400).json({ success: false, message: 'Missing required payment fields' });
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

  if (booking.status === 'cancelled') {
    return res.status(400).json({ success: false, message: 'Cannot process payment for a cancelled booking.' });
  }

  if (booking.status === 'payment_completed') {
    return res.status(409).json({ success: false, message: 'Payment has already been completed for this booking.' });
  }

  const effectiveCustomerId = bodyCustomerId && caller.role === 'admin' ? bodyCustomerId : booking.customerId;
  const paymentId = `pay_${Date.now()}`;
  const txRef = `RR-TXN-${Math.floor(100000 + Math.random() * 900000)}`;

  const payment: Payment = {
    id: paymentId,
    bookingId,
    customerId: effectiveCustomerId,
    mechanicId: booking.mechanicId,
    amount: Number(amount),
    method,
    upiId,
    cardLast4,
    transactionRef: txRef,
    status: 'success',
    paidAt: new Date().toISOString()
  };

  db.createPayment(payment);
  const invoice = db.getInvoiceByBookingId(bookingId);

  // Send notifications
  db.addNotification({
    id: `notif-${Date.now()}-c-pay`,
    userId: effectiveCustomerId,
    title: 'Payment Successful! 💳',
    message: `Payment of ₹${amount} for booking ${bookingId} was successful via ${method.toUpperCase()}. Invoice generated.`,
    type: 'success',
    bookingId,
    read: false,
    createdAt: new Date().toISOString()
  });

  db.addNotification({
    id: `notif-${Date.now()}-m-pay`,
    userId: booking.mechanicId,
    title: 'Customer Payment Received! 💰',
    message: `₹${amount} has been collected for booking ${bookingId}. Added to your earnings.`,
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
