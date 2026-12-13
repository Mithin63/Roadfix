import { Router, Response } from 'express';
import { db, DatabasePersistenceError } from '../services/db';
import { Complaint, ComplaintCategory } from '../types';
import { authenticateToken, requireRole, AuthenticatedRequest } from '../middleware/auth';

const router = Router();

const VALID_COMPLAINT_CATEGORIES: ComplaintCategory[] = [
  'overcharging',
  'delay',
  'bad_behaviour',
  'poor_repair',
  'safety_concern',
  'other'
];

const VALID_COMPLAINT_STATUSES: Array<Complaint['status']> = [
  'open',
  'investigating',
  'resolved',
  'dismissed'
];

// List complaints (customer sees own complaints; admin sees all)
router.get('/', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const requestedCustomerId = req.query.customerId as string | undefined;

  if (caller.role === 'customer') {
    if (requestedCustomerId && requestedCustomerId !== caller.id) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: You cannot view another customer\'s complaints.'
      });
    }
    return res.json({
      success: true,
      complaints: db.getComplaintsByCustomer(caller.id)
    });
  }

  if (caller.role === 'admin') {
    const complaints = requestedCustomerId
      ? db.getComplaintsByCustomer(requestedCustomerId)
      : db.getAllComplaints();
    return res.json({ success: true, complaints });
  }

  return res.status(403).json({
    success: false,
    message: 'Forbidden: Only customers or administrators can access complaints.'
  });
});

// Get single complaint by ID (owner customer or admin)
router.get('/:id', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const complaint = db.getComplaintById(req.params.id);
  if (!complaint) {
    return res.status(404).json({ success: false, message: 'Complaint not found.' });
  }
  if (caller.role !== 'admin' && complaint.customerId !== caller.id) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: You are not authorized to view this complaint.'
    });
  }
  return res.json({ success: true, complaint });
});

// Submit a new customer complaint for a booking
router.post('/', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  if (caller.role === 'mechanic') {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Mechanics cannot file customer complaints.'
    });
  }

  const { bookingId, category, issueType, reason, description, customerId: bodyCustomerId } = req.body;

  if (!bookingId || typeof bookingId !== 'string') {
    return res.status(400).json({ success: false, message: 'bookingId is required.' });
  }

  if (bodyCustomerId && bodyCustomerId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Cannot submit a complaint as another customer.'
    });
  }

  const booking = db.getBooking(bookingId.trim());
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found.' });
  }

  if (caller.role !== 'admin' && booking.customerId !== caller.id) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: You can only file complaints for your own bookings.'
    });
  }

  const rawCategory = String(category || issueType || 'other').trim().toLowerCase() as ComplaintCategory;
  if (!VALID_COMPLAINT_CATEGORIES.includes(rawCategory)) {
    return res.status(400).json({
      success: false,
      message: `Invalid complaint category '${rawCategory}'. Allowed categories: ${VALID_COMPLAINT_CATEGORIES.join(', ')}.`
    });
  }

  const cleanDescription = typeof description === 'string' ? description.trim() : '';
  if (cleanDescription.length < 5) {
    return res.status(400).json({
      success: false,
      message: 'Please provide a complaint description (minimum 5 characters).'
    });
  }

  const now = new Date().toISOString();
  const complaint: Complaint = {
    id: `comp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    bookingId: booking.id,
    customerId: booking.customerId,
    customerName: booking.customerName,
    mechanicId: booking.mechanicId,
    mechanicName: booking.mechanicName || 'Assigned Mechanic',
    category: rawCategory,
    issueType: rawCategory,
    reason: typeof reason === 'string' && reason.trim() ? reason.trim() : rawCategory.replace(/_/g, ' '),
    description: cleanDescription,
    status: 'open',
    createdAt: now,
    updatedAt: now
  };

  try {
    await db.createComplaint(complaint);
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({
      success: false,
      message: err?.message || 'Failed to save complaint to database.'
    });
  }

  // Notify admins
  const admins = db.getAllUsers().filter(u => u.role === 'admin');
  for (const adminUser of admins) {
    db.addNotification({
      id: `notif-${Date.now()}-comp-${adminUser.id}`,
      userId: adminUser.id,
      title: 'New Customer Complaint Filed ⚠️',
      message: `${booking.customerName} filed a '${rawCategory.replace(/_/g, ' ')}' complaint for booking ${booking.id}.`,
      type: 'warning',
      bookingId: booking.id,
      read: false,
      createdAt: now
    });
  }

  res.status(201).json({ success: true, complaint });
});

// Admin updates complaint status and resolution notes
router.patch('/:id', authenticateToken, requireRole(['admin']), async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { status, resolutionNote } = req.body;

  if (!status || !VALID_COMPLAINT_STATUSES.includes(status)) {
    return res.status(400).json({
      success: false,
      message: `Invalid complaint status '${status}'. Allowed: ${VALID_COMPLAINT_STATUSES.join(', ')}.`
    });
  }

  try {
    const updated = await db.updateComplaintStatus(
      id,
      status,
      typeof resolutionNote === 'string' ? resolutionNote.trim() : undefined
    );
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Complaint not found.' });
    }

    db.addNotification({
      id: `notif-${Date.now()}-comp-upd`,
      userId: updated.customerId,
      title: `Complaint ${updated.status === 'resolved' ? 'Resolved ✅' : 'Updated'}`,
      message: `Your complaint (${updated.id}) status is now '${updated.status}'.${updated.resolutionNote ? ` Note: ${updated.resolutionNote}` : ''}`,
      type: updated.status === 'resolved' ? 'success' : 'info',
      bookingId: updated.bookingId,
      read: false,
      createdAt: new Date().toISOString()
    });

    return res.json({ success: true, complaint: updated });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({
      success: false,
      message: err?.message || 'Failed to update complaint.'
    });
  }
});

export default router;
