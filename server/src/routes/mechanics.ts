import { Router, Response } from 'express';
import { db } from '../services/db';
import { findMatchingMechanics } from '../services/matchingService';
import { BreakdownProblem, VehicleCategory } from '../types';
import {
  authenticateToken,
  sanitizeUser,
  AuthenticatedRequest
} from '../middleware/auth';
import {
  validateCoordinates,
  calculateRouteAndEta,
  estimateRoadDistanceAndEta,
  getGpsFreshnessStatus
} from '../services/routingService';

const router = Router();

// Get all mechanics (authenticated)
router.get('/', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const { isOnline, vehicleType, customerLat, customerLng } = req.query;
  let list = db.getAllMechanics();

  if (isOnline === 'true') {
    list = list.filter(m => m.profile.isOnline);
  }

  if (vehicleType) {
    list = list.filter(m => m.profile.supportedVehicleTypes.includes(vehicleType as string));
  }

  const coordCheck =
    customerLat !== undefined && customerLng !== undefined
      ? validateCoordinates(customerLat, customerLng)
      : { valid: false };

  const enriched = list.map(m => {
    const safeMech = sanitizeUser(m);
    const activeJob = db.getActiveBookingForMechanic(m.id);
    const gpsStatus = getGpsFreshnessStatus(m.profile.lastLocationUpdatedAt);
    const est =
      coordCheck.valid && Number.isFinite(m.profile.currentLat) && Number.isFinite(m.profile.currentLng)
        ? estimateRoadDistanceAndEta(m.profile.currentLat, m.profile.currentLng, coordCheck.lat!, coordCheck.lng!)
        : null;

    return {
      ...safeMech,
      isBusy: Boolean(activeJob),
      gpsStatus,
      ...(est
        ? {
            distanceKm: est.roadDistanceKm,
            straightLineDistanceKm: est.straightLineDistanceKm,
            etaMinutes: est.etaMinutes,
            distanceSource: est.distanceSource
          }
        : {})
    };
  });

  res.json({ success: true, mechanics: enriched });
});

// Match mechanics based on customer position, vehicle type, problem, and equipment (LBS + K-NN)
router.post('/match', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const { customerLat, customerLng, vehicleType, problemType, problemTypes, requiredEquipment, maxRadiusKm } = req.body;

  const coordCheck = validateCoordinates(customerLat, customerLng);
  if (!coordCheck.valid) {
    return res.status(400).json({
      success: false,
      message: coordCheck.error || 'Valid customer coordinates are required for mechanic matching.'
    });
  }

  if (!vehicleType || (!problemType && (!problemTypes || problemTypes.length === 0))) {
    return res.status(400).json({ success: false, message: 'vehicleType and problemType are required for mechanic matching.' });
  }

  const outcome = await findMatchingMechanics({
    customerLat: coordCheck.lat!,
    customerLng: coordCheck.lng!,
    vehicleType: vehicleType as VehicleCategory,
    problemType: (problemType || (problemTypes && problemTypes[0]) || 'other') as BreakdownProblem,
    problemTypes: Array.isArray(problemTypes) ? problemTypes : undefined,
    requiredEquipment: Array.isArray(requiredEquipment) ? requiredEquipment : [],
    maxRadiusKm: maxRadiusKm !== undefined ? Number(maxRadiusKm) : undefined
  });

  res.json({
    success: true,
    matches: outcome.matches,
    fallbackApplied: outcome.fallbackApplied,
    fallbackReason: outcome.fallbackReason,
    suggestions: outcome.suggestions,
    counts: outcome.counts
  });
});

// Get mechanic by ID
router.get('/:id', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const user = db.getUser(id);
  const profile = db.getMechanicProfile(id);

  if (!user || !profile) {
    return res.status(404).json({ success: false, message: 'Mechanic not found' });
  }

  const reviews = db.getReviewsByMechanic(id);
  const activeJob = db.getActiveBookingForMechanic(id);
  res.json({
    success: true,
    mechanic: {
      ...sanitizeUser(user),
      profile: {
        ...profile,
        gpsStatus: getGpsFreshnessStatus(profile.lastLocationUpdatedAt)
      },
      isBusy: Boolean(activeJob),
      reviews
    }
  });
});

// Update online status & live timestamped GPS coordinates
router.put('/:id/status', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const caller = req.user!;
  if (caller.id !== id && caller.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Only the mechanic or an administrator can update mechanic status and GPS telemetry.'
    });
  }

  const { isOnline, currentLat, currentLng, lat, lng, accuracy, gpsDisconnected } = req.body;
  const targetLat = currentLat !== undefined ? currentLat : lat;
  const targetLng = currentLng !== undefined ? currentLng : lng;

  const updates: any = {};
  if (typeof isOnline === 'boolean') updates.isOnline = isOnline;

  const now = new Date().toISOString();
  let hasValidGps = false;

  if (gpsDisconnected === true) {
    updates.gpsStatus = 'disconnected';
  } else if (targetLat !== undefined || targetLng !== undefined) {
    const coordCheck = validateCoordinates(targetLat, targetLng);
    if (!coordCheck.valid) {
      return res.status(400).json({
        success: false,
        message: coordCheck.error || 'Invalid mechanic GPS coordinates.'
      });
    }
    hasValidGps = true;
    updates.currentLat = coordCheck.lat!;
    updates.currentLng = coordCheck.lng!;
    updates.lastLocationUpdatedAt = now;
    updates.gpsStatus = 'live';
    if (accuracy !== undefined && Number.isFinite(Number(accuracy))) {
      updates.locationAccuracyMeters = Math.round(Number(accuracy));
    }
  }

  const updatedProfile = db.updateMechanicProfile(id, updates);
  if (!updatedProfile) {
    return res.status(404).json({ success: false, message: 'Mechanic profile not found' });
  }

  // Live GPS telemetry sync: Update active bookings for this mechanic + recalculate road distance & ETA
  const activeBookings = db.getBookingsByMechanic(id).filter(b =>
    ['accepted', 'preparing_equipment', 'en_route', 'travelling', 'arrived', 'diagnosis_started', 'in_progress', 'repair_in_progress'].includes(b.status)
  );

  for (const b of activeBookings) {
    if (gpsDisconnected === true || isOnline === false) {
      await db.updateBooking(b.id, {
        mechanicGpsStatus: gpsDisconnected ? 'disconnected' : getGpsFreshnessStatus(b.mechanicLocationUpdatedAt)
      }).catch(() => {});
    } else if (hasValidGps) {
      const route = await calculateRouteAndEta(
        updates.currentLat,
        updates.currentLng,
        b.customerLat,
        b.customerLng,
        ['en_route', 'travelling'].includes(b.status) ? 0 : 2
      );
      await db.updateBooking(b.id, {
        mechanicLat: updates.currentLat,
        mechanicLng: updates.currentLng,
        mechanicLocationUpdatedAt: now,
        mechanicGpsStatus: 'live',
        straightLineDistanceKm: route.straightLineDistanceKm,
        roadDistanceKm: route.roadDistanceKm,
        distanceKm: route.roadDistanceKm,
        etaMinutes: route.etaMinutes,
        distanceSource: route.distanceSource,
        etaSource: route.etaSource,
        routeGeometry: route.routeGeometry
      }).catch(() => {});
    }
  }

  res.json({ success: true, profile: updatedProfile });
});

// Update equipment and skills
router.put('/:id/profile', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const caller = req.user!;
  if (caller.id !== id && caller.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Only the mechanic or an administrator can update this profile.'
    });
  }

  const { workshopName, skills, equipment, supportedVehicleTypes, serviceRadiusKm, hourlyRate, baseServiceFee } = req.body;

  const updates: any = {};
  if (workshopName) updates.workshopName = workshopName;
  if (Array.isArray(skills)) updates.skills = skills;
  if (Array.isArray(equipment)) updates.equipment = equipment;
  if (Array.isArray(supportedVehicleTypes)) updates.supportedVehicleTypes = supportedVehicleTypes;
  if (serviceRadiusKm) updates.serviceRadiusKm = Number(serviceRadiusKm);
  if (hourlyRate) updates.hourlyRate = Number(hourlyRate);
  if (baseServiceFee) updates.baseServiceFee = Number(baseServiceFee);

  const updated = db.updateMechanicProfile(id, updates);
  if (!updated) {
    return res.status(404).json({ success: false, message: 'Mechanic profile not found' });
  }
  res.json({ success: true, profile: updated });
});

export default router;
