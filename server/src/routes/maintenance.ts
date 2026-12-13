import { Router, Response } from 'express';
import { db } from '../services/db';
import { MaintenanceRecord } from '../types';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth';

const router = Router();

// Get maintenance records for authenticated customer (or admin)
router.get('/', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const requestedCustomerId = req.query.customerId as string | undefined;

  if (requestedCustomerId && requestedCustomerId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden: Cannot access another customer\'s maintenance records.' });
  }

  const customerId = caller.role === 'admin' && requestedCustomerId ? requestedCustomerId : caller.id;
  const records = db.getMaintenanceByCustomer(customerId);
  const vehicles = db.getVehiclesByCustomer(customerId);

  const reminders = vehicles.map(v => {
    const vRecords = records.filter(r => r.vehicleId === v.id);
    const lastRecord = vRecords[vRecords.length - 1];

    const nextKm = (v.odometerKm || 10000) + 5000;
    const isDueSoon = (v.odometerKm || 0) >= (lastRecord?.nextDueKm || 0) - 500;

    return {
      vehicleId: v.id,
      vehicleName: `${v.make} ${v.model}`,
      regNo: v.regNo,
      odometerKm: v.odometerKm,
      lastServiceDate: v.lastServiceDate || lastRecord?.date,
      nextDueKm: lastRecord?.nextDueKm || nextKm,
      nextDueDate: lastRecord?.nextDueDate || '2026-11-30',
      isDueSoon,
      recommendedChecks: ['Engine Oil & Filter', 'Brake Pad Thickness', 'Tyre Tread Depth & PSI', 'Battery Voltage SOH']
    };
  });

  res.json({ success: true, records, reminders });
});

// Add maintenance record
router.post('/', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const { customerId: bodyCustomerId, vehicleId, serviceType, date, odometerKm, cost, notes, reminderMonths } = req.body;

  if (bodyCustomerId && bodyCustomerId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden: Cannot add maintenance record for another customer.' });
  }

  const customerId = caller.role === 'admin' && bodyCustomerId ? bodyCustomerId : caller.id;

  if (!vehicleId || !serviceType || !odometerKm) {
    return res.status(400).json({ success: false, message: 'Missing required maintenance record fields' });
  }

  const vehicle = db.getVehicle(vehicleId);
  if (vehicle && vehicle.customerId !== customerId && caller.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden: Vehicle does not belong to your account.' });
  }

  const months = Number(reminderMonths) || 6;
  const dueDate = new Date();
  dueDate.setMonth(dueDate.getMonth() + months);

  const vehicleName = vehicle ? `${vehicle.make} ${vehicle.model}` : req.body.vehicleName || 'Registered Vehicle';

  const newRecord: MaintenanceRecord = {
    id: `maint-${Date.now()}`,
    customerId,
    vehicleId,
    vehicleName,
    serviceType,
    date: date || new Date().toISOString().split('T')[0],
    odometerKm: Number(odometerKm),
    cost: Number(cost) || 0,
    notes: notes || '',
    reminderMonths: months,
    nextDueKm: Number(odometerKm) + 10000,
    nextDueDate: dueDate.toISOString().split('T')[0]
  };

  db.addMaintenanceRecord(newRecord);

  if (vehicle) {
    db.updateVehicle(vehicleId, {
      lastServiceDate: newRecord.date,
      odometerKm: newRecord.odometerKm
    });
  }

  res.status(201).json({ success: true, record: newRecord });
});

export default router;
