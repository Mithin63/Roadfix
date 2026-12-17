import { Router, Response } from 'express';
import { db, ACTIVE_BOOKING_STATUSES, DatabasePersistenceError } from '../services/db';
import { findMatchingMechanics } from '../services/matchingService';
import { BreakdownProblem, MechanicProfile, User, VehicleCategory } from '../types';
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

function formatCoarseArea(address?: string): string {
  if (!address) return 'Service Area';
  const parts = address.split(',').map(p => p.trim()).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : 'Service Area';
}

function buildPublicProfile(profile: MechanicProfile, includeLiveTracking: boolean) {
  const gpsStatus = getGpsFreshnessStatus(profile.lastLocationUpdatedAt);
  return {
    userId: profile.userId,
    workshopName: profile.workshopName,
    experienceYears: profile.experienceYears,
    rating: profile.rating,
    reviewCount: profile.reviewCount,
    isVerified: profile.isVerified,
    skills: profile.skills,
    supportedVehicleTypes: profile.supportedVehicleTypes,
    equipment: profile.equipment,
    isOnline: profile.isOnline,
    serviceRadiusKm: profile.serviceRadiusKm,
    hourlyRate: profile.hourlyRate,
    baseServiceFee: profile.baseServiceFee,
    totalRepairs: profile.totalRepairs,
    address: includeLiveTracking ? profile.address : formatCoarseArea(profile.address),
    gpsStatus,
    ...(includeLiveTracking
      ? {
          currentLat: profile.currentLat,
          currentLng: profile.currentLng,
          lastLocationUpdatedAt: profile.lastLocationUpdatedAt
        }
      : {})
  };
}

function formatMechanicForCaller(
  user: User,
  profile: MechanicProfile,
  caller: { id: string; role: string },
  hasActiveBooking: boolean,
  allowActiveDetails: boolean
) {
  const isPrivileged = caller.role === 'admin' || caller.id === user.id;
  if (isPrivileged) {
    return {
      ...sanitizeUser(user),
      profile: {
        ...profile,
        gpsStatus: getGpsFreshnessStatus(profile.lastLocationUpdatedAt)
      }
    };
  }

  const revealContactAndCoords = allowActiveDetails && hasActiveBooking;
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    avatar: user.avatar,
    createdAt: user.createdAt,
    isBlocked: user.isBlocked,
    ...(revealContactAndCoords ? { phone: user.phone } : {}),
    profile: buildPublicProfile(profile, revealContactAndCoords)
  };
}

// Get all mechanics (authenticated; hides phone, email & exact GPS coordinates from public/customer listings)
router.get('/', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const { isOnline, isVerified, vehicleType, customerLat, customerLng } = req.query;
  let list = db.getAllMechanics();

  if (isOnline === 'true') {
    list = list.filter(m => m.profile.isOnline);
  }

  if (isVerified === 'true') {
    list = list.filter(m => m.profile.isVerified);
  }

  if (vehicleType) {
    list = list.filter(m => m.profile.supportedVehicleTypes.includes(vehicleType as string));
  }

  const coordCheck =
    customerLat !== undefined && customerLng !== undefined
      ? validateCoordinates(customerLat, customerLng)
      : { valid: false };

  const enriched = list.map(m => {
    const activeJob = db.getActiveBookingForMechanic(m.id);
    const gpsStatus = getGpsFreshnessStatus(m.profile.lastLocationUpdatedAt);
    const hasValidCoordinates = validateCoordinates(m.profile.currentLat, m.profile.currentLng).valid;
    const est =
      coordCheck.valid && hasValidCoordinates
        ? estimateRoadDistanceAndEta(
            m.profile.currentLat!,
            m.profile.currentLng!,
            coordCheck.lat!,
            coordCheck.lng!
          )
        : null;

    const safeMech = formatMechanicForCaller(m, m.profile, caller, false, false);

    return {
      ...safeMech,
      isBusy: Boolean(activeJob),
      hasValidCoordinates,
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

  if (coordCheck.valid) {
    enriched.sort((a: any, b: any) => {
      const distA = typeof a.distanceKm === 'number' ? a.distanceKm : Number.POSITIVE_INFINITY;
      const distB = typeof b.distanceKm === 'number' ? b.distanceKm : Number.POSITIVE_INFINITY;
      return distA - distB;
    });
  }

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

// Get mechanic by ID (reveals phone & live tracking coords only to self, admin, or customer with active booking)
router.get('/:id', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const caller = req.user!;
  const user = db.getUser(id);
  const profile = db.getMechanicProfile(id);

  if (!user || !profile) {
    return res.status(404).json({ success: false, message: 'Mechanic not found' });
  }

  const reviews = db.getReviewsByMechanic(id);
  const activeJob = db.getActiveBookingForMechanic(id);
  const callerHasActiveBooking =
    caller.role === 'customer' &&
    db.getBookingsByCustomer(caller.id).some(
      b => b.mechanicId === id && ACTIVE_BOOKING_STATUSES.includes(b.status)
    );

  const safeMechanic = formatMechanicForCaller(user, profile, caller, callerHasActiveBooking, true);

  res.json({
    success: true,
    mechanic: {
      ...safeMechanic,
      isBusy: Boolean(activeJob),
      hasActiveBooking: callerHasActiveBooking,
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

  let updatedProfile;
  try {
    updatedProfile = await db.updateMechanicProfile(id, updates);
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 503;
    return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to persist mechanic status.' });
  }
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
router.put('/:id/profile', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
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

  try {
    const updated = await db.updateMechanicProfile(id, updates);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Mechanic profile not found' });
    }
    res.json({ success: true, profile: updated });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 503;
    return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to persist mechanic profile.' });
  }
});

export default router;
