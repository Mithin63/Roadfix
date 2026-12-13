import { Router, Response } from 'express';
import { db } from '../services/db';
import { EmergencyContact } from '../types';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth';
import { validateCoordinates } from '../services/routingService';

const router = Router();

// Get emergency contacts for authenticated customer
router.get('/contacts', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const requestedCustomerId = req.query.customerId as string | undefined;

  if (requestedCustomerId && requestedCustomerId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden: Cannot access another user\'s emergency contacts.' });
  }

  const customerId = caller.role === 'admin' && requestedCustomerId ? requestedCustomerId : caller.id;
  const contacts = db.getEmergencyContacts(customerId);
  res.json({ success: true, contacts });
});

// Add emergency contact
router.post('/contacts', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const { customerId: bodyCustomerId, name, phone, relationship } = req.body;

  if (bodyCustomerId && bodyCustomerId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden: Cannot add emergency contact to another account.' });
  }

  const customerId = caller.role === 'admin' && bodyCustomerId ? bodyCustomerId : caller.id;
  if (!name || !phone) {
    return res.status(400).json({ success: false, message: 'name and phone are required' });
  }

  const newContact: EmergencyContact = {
    id: `ec-${Date.now()}`,
    customerId,
    name,
    phone,
    relationship: relationship || 'Family'
  };

  db.addEmergencyContact(newContact);
  res.status(201).json({ success: true, contact: newContact });
});

// Delete emergency contact (owner or admin)
router.delete('/contacts/:id', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const caller = req.user!;
  const contact = db.emergencyContacts.get(id);
  if (!contact) {
    return res.status(404).json({ success: false, message: 'Contact not found' });
  }
  if (contact.customerId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden: Cannot delete another user\'s emergency contact.' });
  }

  db.deleteEmergencyContact(id);
  res.json({ success: true, message: 'Emergency contact removed' });
});

// Trigger SOS Alert (authenticated, requires valid coordinates)
router.post('/trigger', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const { customerId: bodyCustomerId, lat, lng, address } = req.body;

  if (bodyCustomerId && bodyCustomerId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden: Cannot trigger SOS for another user.' });
  }

  const customerId = caller.role === 'admin' && bodyCustomerId ? bodyCustomerId : caller.id;
  const coordCheck = validateCoordinates(lat, lng);
  if (!coordCheck.valid) {
    return res.status(400).json({
      success: false,
      message: coordCheck.error || 'Valid GPS or pinned coordinates are required to broadcast SOS location.'
    });
  }

  const customer = db.getUser(customerId);
  const contacts = db.getEmergencyContacts(customerId);

  const googleMapsUrl = `https://www.google.com/maps?q=${coordCheck.lat!},${coordCheck.lng!}`;
  const alertPayload = {
    timestamp: new Date().toISOString(),
    customerName: customer?.name || 'Customer',
    phone: customer?.phone || 'Not specified',
    location: {
      lat: coordCheck.lat!,
      lng: coordCheck.lng!,
      address: address || 'Pinned GPS coordinates',
      mapsLink: googleMapsUrl
    },
    notifiedContactsCount: contacts.length,
    contactsNotified: contacts.map(c => ({
      name: c.name,
      phone: c.phone,
      simulatedSms: `EMERGENCY ALERT: ${customer?.name || 'Your contact'} has activated RoadRescue AI SOS. Location: ${address || 'GPS coords'} (${googleMapsUrl})`
    })),
    nearbyServices: [
      { name: 'National Emergency Helpline', phone: '112', type: 'Police / Highway Patrol' },
      { name: 'Highway Traffic Police (Toll Free)', phone: '1033', type: 'Road Incident Management' },
      { name: 'Ambulance Emergency Response', phone: '108', type: 'Medical' },
      { name: 'RoadRescue 24x7 Incident Control Room', phone: '+91 1800-RESCUE-AI', type: 'Roadside Tow & Recovery' }
    ],
    status: 'ACTIVE_EMERGENCY_TRACKING',
    disclaimer: 'Simulated SOS dispatch. For life-threatening emergencies, directly dial 112 or 108.'
  };

  db.addNotification({
    id: `notif-${Date.now()}-sos`,
    userId: customerId,
    title: '🚨 SOS Emergency Broadcast Active',
    message: `Location shared with ${contacts.length} emergency contacts. Incident tracking initiated.`,
    type: 'emergency',
    read: false,
    createdAt: new Date().toISOString()
  });

  res.json({ success: true, sos: alertPayload });
});

export default router;
