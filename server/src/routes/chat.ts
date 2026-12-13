import { Router, Response } from 'express';
import { db } from '../services/db';
import { ChatMessage } from '../types';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth';

const router = Router();

// Get chat messages for a booking (participants or admin)
router.get('/:bookingId', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const { bookingId } = req.params;
  const caller = req.user!;
  const booking = db.getBooking(bookingId);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }
  if (caller.role !== 'admin' && booking.customerId !== caller.id && booking.mechanicId !== caller.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Not authorized to view this chat.' });
  }

  const messages = db.getChatMessages(bookingId);
  res.json({ success: true, messages });
});

// Send a chat message (participants or admin)
router.post('/:bookingId', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const { bookingId } = req.params;
  const caller = req.user!;
  const booking = db.getBooking(bookingId);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }
  if (caller.role !== 'admin' && booking.customerId !== caller.id && booking.mechanicId !== caller.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Not authorized to post in this chat.' });
  }

  const { text, imageUrl } = req.body;
  if (!text || !text.trim()) {
    return res.status(400).json({ success: false, message: 'Message text is required' });
  }

  const senderRole = caller.role === 'mechanic' ? 'mechanic' : caller.role === 'customer' ? 'customer' : 'system';
  const message: ChatMessage = {
    id: `msg-${Date.now()}`,
    bookingId,
    senderId: caller.id,
    senderRole,
    text: text.trim(),
    imageUrl,
    timestamp: new Date().toISOString()
  };

  db.addChatMessage(bookingId, message);

  const recipientId = senderRole === 'customer' ? booking.mechanicId : booking.customerId;
  db.addNotification({
    id: `notif-${Date.now()}-chat`,
    userId: recipientId,
    title: `Message from ${senderRole === 'customer' ? booking.customerName : booking.mechanicName || 'Mechanic'} 💬`,
    message: text.length > 60 ? `${text.substring(0, 60)}...` : text,
    type: 'info',
    bookingId,
    read: false,
    createdAt: new Date().toISOString()
  });

  res.status(201).json({ success: true, message });
});

export default router;
