import { Router, Response } from 'express';
import { db, DatabasePersistenceError } from '../services/db';
import { Vehicle } from '../types';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth';

const router = Router();

// Get vehicles for authenticated customer (or admin)
router.get('/', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const requestedCustomerId = req.query.customerId as string | undefined;

  if (requestedCustomerId && requestedCustomerId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: You cannot view another customer\'s vehicles.'
    });
  }

  const targetCustomerId = caller.role === 'admin' && requestedCustomerId ? requestedCustomerId : caller.id;
  const vehicles = db.getVehiclesByCustomer(targetCustomerId);
  res.json({ success: true, vehicles });
});

// Add a new vehicle
router.post('/', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const { customerId: bodyCustomerId, type, make, model, year, regNo, licensePlate, fuelType, color, odometerKm } = req.body;

  if (bodyCustomerId && bodyCustomerId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Cannot add a vehicle to another customer account.'
    });
  }

  const customerId = caller.role === 'admin' && bodyCustomerId ? bodyCustomerId : caller.id;
  const effectiveRegNo = regNo || licensePlate;

  if (!make || !model || !effectiveRegNo) {
    return res.status(400).json({ success: false, message: 'Missing required vehicle fields (make, model, regNo/licensePlate)' });
  }

  const newVehicle: Vehicle = {
    id: `veh-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    customerId,
    type: type || 'car',
    make: make.trim(),
    model: model.trim(),
    year: Number(year) || new Date().getFullYear(),
    regNo: effectiveRegNo.toUpperCase().trim(),
    fuelType: fuelType || 'petrol',
    color: color || 'Silver',
    lastServiceDate: new Date().toISOString().split('T')[0],
    odometerKm: Number(odometerKm) || 10000
  };

  try {
    await db.addVehicle(newVehicle);
    res.status(201).json({ success: true, vehicle: newVehicle });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to save vehicle.' });
  }
});

// Update vehicle details (owner or admin)
router.put('/:id', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const caller = req.user!;
  const existing = db.getVehicle(id);
  if (!existing) {
    return res.status(404).json({ success: false, message: 'Vehicle not found' });
  }
  if (existing.customerId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden: You do not own this vehicle.' });
  }

  const { type, make, model, year, regNo, fuelType, color, odometerKm, lastServiceDate } = req.body;

  const updates: Partial<Vehicle> = {};
  if (type) updates.type = type;
  if (make) updates.make = make.trim();
  if (model) updates.model = model.trim();
  if (year) updates.year = Number(year);
  if (regNo) updates.regNo = regNo.toUpperCase().trim();
  if (fuelType) updates.fuelType = fuelType;
  if (color) updates.color = color;
  if (odometerKm !== undefined) updates.odometerKm = Number(odometerKm);
  if (lastServiceDate) updates.lastServiceDate = lastServiceDate;

  try {
    const updated = await db.updateVehicle(id, updates);
    res.json({ success: true, vehicle: updated });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to update vehicle.' });
  }
});

// Delete vehicle (owner or admin)
router.delete('/:id', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const caller = req.user!;
  const existing = db.getVehicle(id);
  if (!existing) {
    return res.status(404).json({ success: false, message: 'Vehicle not found' });
  }
  if (existing.customerId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden: You do not own this vehicle.' });
  }

  try {
    await db.deleteVehicle(id);
    res.json({ success: true, message: 'Vehicle removed successfully' });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to delete vehicle.' });
  }
});

export default router;
