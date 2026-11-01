import { Router, Request, Response } from 'express';
import { db } from '../services/db';
import { Vehicle } from '../types';
import { optionalAuth, AuthenticatedRequest } from '../middleware/auth';

const router = Router();

// Get vehicles for a customer
router.get('/', optionalAuth, (req: Request, res: Response) => {
  const customerId = (req.query.customerId as string) || (req as AuthenticatedRequest).user?.id || (req.headers['x-user-id'] as string);
  if (!customerId) {
    return res.status(400).json({ success: false, message: 'customerId is required' });
  }

  const vehicles = db.getVehiclesByCustomer(customerId);
  res.json({ success: true, vehicles });
});

// Add a new vehicle
router.post('/', optionalAuth, (req: Request, res: Response) => {
  const { customerId: bodyCustomerId, type, make, model, year, regNo, licensePlate, fuelType, color, odometerKm } = req.body;
  const customerId = bodyCustomerId || (req as AuthenticatedRequest).user?.id || (req.headers['x-user-id'] as string);
  const effectiveRegNo = regNo || licensePlate;

  if (!customerId || !make || !model || !effectiveRegNo) {
    return res.status(400).json({ success: false, message: 'Missing required vehicle fields (make, model, regNo/licensePlate)' });
  }

  const newVehicle: Vehicle = {
    id: `veh-${Date.now()}`,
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

  db.addVehicle(newVehicle);
  res.status(201).json({ success: true, vehicle: newVehicle });
});

// Update vehicle details
router.put('/:id', (req: Request, res: Response) => {
  const { id } = req.params;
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

  const updated = db.updateVehicle(id, updates);
  if (!updated) {
    return res.status(404).json({ success: false, message: 'Vehicle not found' });
  }

  res.json({ success: true, vehicle: updated });
});

// Delete vehicle
router.delete('/:id', (req: Request, res: Response) => {
  const { id } = req.params;
  const deleted = db.deleteVehicle(id);
  if (!deleted) {
    return res.status(404).json({ success: false, message: 'Vehicle not found' });
  }
  res.json({ success: true, message: 'Vehicle removed successfully' });
});

export default router;
