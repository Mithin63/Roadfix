import { Router, Response } from 'express';
import { db } from '../services/db';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth';

const router = Router();

// Get notifications for authenticated user
router.get('/', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const requestedUserId = req.query.userId as string | undefined;

  if (requestedUserId && requestedUserId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden: Cannot access another user\'s notifications.' });
  }

  const targetUserId = caller.role === 'admin' && requestedUserId ? requestedUserId : caller.id;
  const notifications = db.getNotificationsByUser(targetUserId);
  const unreadCount = notifications.filter(n => !n.read).length;

  res.json({ success: true, notifications, unreadCount });
});

// Mark notification as read
router.patch('/:id/read', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const caller = req.user!;
  const notif = db.notifications.get(id);
  if (!notif) {
    return res.status(404).json({ success: false, message: 'Notification not found' });
  }
  if (notif.userId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden: Cannot modify another user\'s notification.' });
  }

  const updated = db.markNotificationAsRead(id);
  res.json({ success: true, updated });
});

export default router;
