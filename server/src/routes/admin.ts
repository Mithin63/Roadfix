import { Router, Request, Response } from 'express';
import { db, DatabasePersistenceError } from '../services/db';
import { getDatabaseStatus } from '../config/database';
import { PROBLEM_CATALOG } from '../data/seeds';
import { authenticateToken, requireRole, sanitizeUser } from '../middleware/auth';

const router = Router();

// All admin routes require authenticated admin role
router.use(authenticateToken, requireRole(['admin']));

// Platform analytics and overview stats
router.get('/stats', (_req: Request, res: Response) => {
  const allUsers = db.getAllUsers();
  const customers = allUsers.filter(u => u.role === 'customer');
  const mechanics = db.getAllMechanics();
  const bookings = db.getAllBookings();

  const activeRequests = bookings.filter(b =>
    !['completed', 'repair_completed', 'payment_completed', 'cancelled'].includes(b.status)
  ).length;

  const completedRepairs = bookings.filter(b =>
    ['completed', 'repair_completed', 'payment_completed'].includes(b.status)
  ).length;

  const totalRevenue = bookings
    .filter(b => b.status === 'payment_completed')
    .reduce((sum, b) => sum + (b.pricing.total || 0), 0);

  const reviews = db.getAllReviews();
  const avgRating = reviews.length > 0
    ? Math.round((reviews.reduce((sum, r) => sum + r.overallRating, 0) / reviews.length) * 10) / 10
    : 4.8;

  const categoryCounts: Record<string, number> = {};
  bookings.forEach(b => {
    categoryCounts[b.problemType] = (categoryCounts[b.problemType] || 0) + 1;
  });

  const problemBreakdown = Object.entries(categoryCounts).map(([type, count]) => ({
    type,
    label: PROBLEM_CATALOG.find(p => p.id === type)?.label || type.replace(/_/g, ' '),
    count
  }));

  const now = new Date();
  const dailyBookings: { date: string; count: number; revenue: number }[] = [];

  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().split('T')[0];
    const displayDate = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

    const dayBookings = bookings.filter(b => b.createdAt && b.createdAt.startsWith(dateStr));
    const dayRevenue = dayBookings
      .filter(b => b.status === 'payment_completed' || b.pricing?.isFinal)
      .reduce((sum, b) => sum + (b.pricing?.total || 0), 0);

    dailyBookings.push({
      date: displayDate,
      count: dayBookings.length,
      revenue: dayRevenue
    });
  }

  res.json({
    success: true,
    stats: {
      totalUsers: allUsers.length,
      totalCustomers: customers.length,
      totalMechanics: mechanics.length,
      totalBookings: bookings.length,
      activeRequests,
      completedRepairs,
      totalRevenue,
      averageRating: avgRating,
      onlineMechanics: mechanics.filter(m => m.profile.isOnline).length,
      verifiedMechanics: mechanics.filter(m => m.profile.isVerified).length,
      problemBreakdown,
      dailyBookings
    }
  });
});

// Users management (never expose password hashes)
router.get('/users', (_req: Request, res: Response) => {
  const users = db.getAllUsers().map(u => sanitizeUser(u));
  res.json({ success: true, users });
});

// All registrations with vehicles and mechanic profiles
router.get('/registrations', (_req: Request, res: Response) => {
  const registrations = db.getRegisteredUsersDetails().map(r => sanitizeUser(r));
  const dbStatus = getDatabaseStatus();
  res.json({
    success: true,
    totalRegistered: registrations.length,
    serverEngine: dbStatus.mongoConnected ? 'Node.js Express + MongoDB' : 'Node.js Express (Temporary Local Fallback)',
    persistenceMode: dbStatus.persistenceMode,
    registrations
  });
});

// Toggle block status
router.patch('/users/:id/block', async (req: Request, res: Response) => {
  const { id } = req.params;
  const { isBlocked } = req.body;

  try {
    const updated = await db.updateUser(id, { isBlocked: Boolean(isBlocked) });
    if (!updated) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.json({ success: true, user: sanitizeUser(updated) });
  } catch (err: any) {
    res.status(503).json({ success: false, message: err?.message || 'Database persistence error.' });
  }
});

// Verify or reject mechanic
router.patch('/mechanics/:id/verify', async (req: Request, res: Response) => {
  const { id } = req.params;
  const { isVerified, status } = req.body;

  const profile = db.getMechanicProfile(id);
  if (!profile) {
    return res.status(404).json({ success: false, message: 'Mechanic profile not found' });
  }

  try {
    const updated = await db.updateMechanicProfile(id, {
      isVerified: Boolean(isVerified),
      verificationDocs: {
        ...profile.verificationDocs,
        status: status || (isVerified ? 'verified' : 'rejected')
      }
    });

    db.addNotification({
      id: `notif-${Date.now()}-verify`,
      userId: id,
      title: isVerified ? 'Account Verified! ✅' : 'Verification Update ⚠️',
      message: isVerified
        ? 'Congratulations! Your mechanic profile and credentials have been verified by administration. You now carry the Verified Mechanic badge.'
        : 'Your verification submission was rejected or needs additional document uploads.',
      type: isVerified ? 'success' : 'warning',
      read: false,
      createdAt: new Date().toISOString()
    });

    res.json({ success: true, profile: updated });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 503;
    res.status(statusCode).json({ success: false, message: err?.message || 'Failed to persist mechanic verification.' });
  }
});

// Complaints management
router.get('/complaints', (_req: Request, res: Response) => {
  const complaints = db.getAllComplaints();
  res.json({ success: true, complaints });
});

router.patch('/complaints/:id', async (req: Request, res: Response) => {
  const { id } = req.params;
  const { status, resolutionNote } = req.body;
  const allowedStatuses = ['open', 'investigating', 'resolved', 'dismissed'];

  if (!status || !allowedStatuses.includes(status)) {
    return res.status(400).json({
      success: false,
      message: `Invalid complaint status '${status}'. Allowed: ${allowedStatuses.join(', ')}.`
    });
  }

  try {
    const updated = await db.updateComplaintStatus(
      id,
      status,
      typeof resolutionNote === 'string' ? resolutionNote.trim() : undefined
    );
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Complaint not found' });
    }

    db.addNotification({
      id: `notif-${Date.now()}-comp-adm`,
      userId: updated.customerId,
      title: `Complaint ${updated.status === 'resolved' ? 'Resolved ✅' : 'Updated'}`,
      message: `Complaint ${updated.id} status updated to '${updated.status}'.${updated.resolutionNote ? ` Resolution: ${updated.resolutionNote}` : ''}`,
      type: updated.status === 'resolved' ? 'success' : 'info',
      bookingId: updated.bookingId,
      read: false,
      createdAt: new Date().toISOString()
    });

    res.json({ success: true, complaint: updated });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 503;
    res.status(statusCode).json({ success: false, message: err?.message || 'Failed to persist complaint update.' });
  }
});

// Problem catalog & pricing
const currentCatalog = [...PROBLEM_CATALOG];

router.get('/pricing-catalog', (_req: Request, res: Response) => {
  res.json({ success: true, catalog: currentCatalog });
});

router.put('/pricing-catalog/:id', (req: Request, res: Response) => {
  const { id } = req.params;
  const { basePrice, labourEst, timeEstMinutes } = req.body;

  const item = currentCatalog.find(p => p.id === id);
  if (!item) {
    return res.status(404).json({ success: false, message: 'Catalog item not found' });
  }

  if (basePrice !== undefined) item.basePrice = Number(basePrice);
  if (labourEst !== undefined) item.labourEst = Number(labourEst);
  if (timeEstMinutes !== undefined) item.timeEstMinutes = Number(timeEstMinutes);

  res.json({ success: true, item });
});

export default router;
