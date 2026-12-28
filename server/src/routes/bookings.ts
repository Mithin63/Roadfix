import { Router, Response } from 'express';
import {
  db,
  DatabasePersistenceError,
  calculateDistanceKm,
  isValidBookingStatus,
  isValidStatusTransition
} from '../services/db';
import {
  Booking,
  BookingStatus,
  SparePart,
  AdditionalCharge,
  BreakdownProblem,
  EquipmentChecklistItem
} from '../types';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth';
import {
  validateCoordinates,
  validateAddressMatchesCoordinates,
  calculateRouteAndEta,
  getGpsFreshnessStatus
} from '../services/routingService';
import { findMatchingMechanics, evaluateMechanicCompatibility } from '../services/matchingService';
import { PROBLEM_CATALOG } from '../data/seeds';

const router = Router();

function buildEquipmentChecklist(requiredEquipment: string[], mechanicEquipment: string[]): {
  checklist: EquipmentChecklistItem[];
  missingEquipment: string[];
} {
  const mechLower = (mechanicEquipment || []).map(e => e.toLowerCase());
  const checklist: EquipmentChecklistItem[] = (requiredEquipment || []).map(eq => {
    const tokens = eq.toLowerCase().split(/[\s/_-]+/).filter(t => t.length >= 3);
    const available = mechLower.some(me => me.includes(eq.toLowerCase()) || eq.toLowerCase().includes(me) || tokens.some(t => me.includes(t)));
    return {
      name: eq,
      confirmed: false,
      availableInInventory: available
    };
  });
  const missingEquipment = checklist.filter(c => !c.availableInInventory).map(c => c.name);
  return { checklist, missingEquipment };
}

function enrichBookingWithLiveTelemetry(booking: Booking): Booking & { mechanicOnline?: boolean } {
  const mechProfile = db.getMechanicProfile(booking.mechanicId);
  const computedGpsStatus = getGpsFreshnessStatus(
    booking.mechanicLocationUpdatedAt || mechProfile?.lastLocationUpdatedAt
  );
  const isDisconnected =
    mechProfile?.isOnline === false ||
    mechProfile?.gpsStatus === 'disconnected' ||
    booking.mechanicGpsStatus === 'disconnected';
  return {
    ...booking,
    mechanicGpsStatus: isDisconnected ? 'disconnected' : computedGpsStatus,
    mechanicOnline: mechProfile?.isOnline
  };
}

function canAccessBooking(user: { id: string; role: string }, booking: Booking): boolean {
  if (user.role === 'admin') return true;
  if (user.role === 'customer' && booking.customerId === user.id) return true;
  if (user.role === 'mechanic' && booking.mechanicId === user.id) return true;
  return false;
}

// Get bookings (role-scoped)
router.get('/', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const { customerId, mechanicId, status } = req.query;

  let bookings = db.getAllBookings();

  if (caller.role === 'customer') {
    if (customerId && customerId !== caller.id) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: You cannot access another customer\'s bookings.'
      });
    }
    bookings = bookings.filter(b => b.customerId === caller.id);
  } else if (caller.role === 'mechanic') {
    if (mechanicId && mechanicId !== caller.id) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: You cannot access another mechanic\'s bookings.'
      });
    }
    bookings = bookings.filter(b => b.mechanicId === caller.id);
  } else {
    // Admin may filter freely
    if (customerId) {
      bookings = bookings.filter(b => b.customerId === customerId);
    }
    if (mechanicId) {
      bookings = bookings.filter(b => b.mechanicId === mechanicId);
    }
  }

  if (status) {
    bookings = bookings.filter(b => b.status === status);
  }

  res.json({
    success: true,
    bookings: bookings.map(enrichBookingWithLiveTelemetry)
  });
});

// Get single booking (strictly owner customer, assigned mechanic, or admin)
router.get('/:id', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const booking = db.getBooking(id);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }

  if (!canAccessBooking(req.user!, booking)) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: You are not authorized to view this booking or its location details.'
    });
  }

  const chat = db.getChatMessages(id);
  const invoice = db.getInvoiceByBookingId(id);

  res.json({
    success: true,
    booking: enrichBookingWithLiveTelemetry(booking),
    chat,
    invoice
  });
});

// Create new booking
router.post('/', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  if (caller.role === 'mechanic') {
    return res.status(403).json({
      success: false,
      message: 'Mechanics cannot create customer breakdown bookings.'
    });
  }

  const {
    customerId: bodyCustomerId,
    vehicleId,
    vehicleInfo,
    problemType,
    serviceType,
    problemTypes,
    problemDescription,
    notes,
    voiceNoteUrl,
    mediaUrls,
    customerLat,
    customerLng,
    customerAddress,
    verifiedLat,
    verifiedLng,
    locationAccuracyMeters,
    locationSource,
    locationUpdatedAt,
    pickupLocation,
    aiDiagnosis,
    allowDuplicate
  } = req.body;

  // Enforce authenticated customer identity (unless admin specifies customerId)
  if (caller.role === 'customer' && bodyCustomerId && bodyCustomerId !== caller.id) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Cannot create a booking on behalf of another customer.'
    });
  }
  const customerId = caller.role === 'admin' && bodyCustomerId ? bodyCustomerId : caller.id;

  const rawLat = customerLat !== undefined ? customerLat : pickupLocation?.latitude;
  const rawLng = customerLng !== undefined ? customerLng : pickupLocation?.longitude;
  const coordCheck = validateCoordinates(rawLat, rawLng);
  if (!coordCheck.valid) {
    return res.status(400).json({
      success: false,
      message: coordCheck.error || 'Valid customer latitude and longitude are required.'
    });
  }
  const resolvedLat = coordCheck.lat!;
  const resolvedLng = coordCheck.lng!;
  const resolvedAddress = (customerAddress || pickupLocation?.address || '').trim();
  if (!resolvedAddress) {
    return res.status(400).json({
      success: false,
      message: 'Customer breakdown address or pinned location label is required.'
    });
  }

  const addrCoordCheck = await validateAddressMatchesCoordinates(
    resolvedAddress,
    resolvedLat,
    resolvedLng,
    { verifiedLat, verifiedLng }
  );
  if (!addrCoordCheck.valid) {
    return res.status(400).json({
      success: false,
      code: 'LOCATION_ADDRESS_MISMATCH',
      message: addrCoordCheck.error || 'Submitted address and GPS coordinates do not match.'
    });
  }

  const resolvedProblem = (problemType || serviceType || (problemTypes && problemTypes[0]) || 'flat_tyre') as BreakdownProblem;
  const resolvedProblemTypes = Array.isArray(problemTypes) && problemTypes.length > 0 ? problemTypes : [resolvedProblem];
  const resolvedDescription = problemDescription || notes || 'Roadside assistance requested';

  const customer = db.getUser(customerId);
  if (!customer) {
    return res.status(404).json({ success: false, message: 'Customer account not found.' });
  }

  // Prevent duplicate active bookings for the same customer/vehicle
  if (!allowDuplicate) {
    const duplicate = db.findDuplicateActiveBooking(customerId, vehicleId);
    if (duplicate) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_BOOKING',
        message: `You already have an active roadside booking (${duplicate.id}) in status '${duplicate.status}'. Please track or cancel it before creating another.`,
        existingBookingId: duplicate.id
      });
    }
  }

  // Resolve vehicle
  let vehicle = vehicleId ? db.getVehicle(vehicleId) : undefined;
  if (vehicle && vehicle.customerId !== customerId && caller.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Selected vehicle does not belong to your account.'
    });
  }

  if (!vehicle) {
    const userVehicles = db.getVehiclesByCustomer(customerId);
    if (userVehicles.length > 0 && !vehicleInfo) {
      vehicle = userVehicles[0];
    } else if (vehicleInfo && vehicleInfo.make && vehicleInfo.model) {
      vehicle = {
        id: `veh-${Date.now()}`,
        customerId,
        type: vehicleInfo.type || 'car',
        make: vehicleInfo.make,
        model: vehicleInfo.model,
        year: Number(vehicleInfo.year) || new Date().getFullYear(),
        regNo: (vehicleInfo.regNo || vehicleInfo.licensePlate || 'PENDING').toUpperCase(),
        fuelType: vehicleInfo.fuelType || 'petrol',
        color: vehicleInfo.color || 'White',
        lastServiceDate: new Date().toISOString().split('T')[0],
        odometerKm: 10000
      };
      await db.addVehicle(vehicle);
    } else {
      vehicle = {
        id: `veh-${Date.now()}`,
        customerId,
        type: 'car',
        make: 'General',
        model: 'Vehicle',
        year: new Date().getFullYear(),
        regNo: 'ROADFIX-AUTO',
        fuelType: 'petrol',
        color: 'White',
        lastServiceDate: new Date().toISOString().split('T')[0],
        odometerKm: 10000
      };
    }
  }

  // Smart Mechanic Allocation & Busy/Offline/Verified/Compatibility Validation
  let mechanicId: string | undefined = req.body.mechanicId;
  const catalogEquipment =
    PROBLEM_CATALOG.find(p => p.id === resolvedProblem)?.requiredEquipment || [];
  const requiredEquipment: string[] = Array.isArray(aiDiagnosis?.requiredEquipment)
    ? aiDiagnosis.requiredEquipment
    : catalogEquipment;

  if (mechanicId) {
    const requestedMech = db.getUser(mechanicId);
    const requestedProf = db.getMechanicProfile(mechanicId);
    if (!requestedMech || !requestedProf || requestedMech.isBlocked) {
      return res.status(404).json({ success: false, message: 'Selected mechanic was not found or is unavailable.' });
    }
    if (!requestedProf.isVerified) {
      return res.status(403).json({
        success: false,
        code: 'MECHANIC_NOT_VERIFIED',
        message: `Mechanic ${requestedMech.name} is pending administrator verification and cannot be assigned yet.`
      });
    }
    if (!requestedProf.isOnline) {
      return res.status(409).json({
        success: false,
        code: 'MECHANIC_OFFLINE',
        message: `Mechanic ${requestedMech.name} is currently offline. Please select an online mechanic.`
      });
    }
    const busyJob = db.getActiveBookingForMechanic(mechanicId);
    if (busyJob) {
      return res.status(409).json({
        success: false,
        code: 'MECHANIC_BUSY',
        message: `Mechanic ${requestedMech.name} is already assigned to another active breakdown (${busyJob.id}). Please select another available mechanic.`
      });
    }
    if (!requestedProf.supportedVehicleTypes.includes(vehicle.type)) {
      return res.status(400).json({
        success: false,
        code: 'VEHICLE_NOT_SUPPORTED',
        message: `Mechanic ${requestedMech.name} does not service '${vehicle.type}' vehicles (supported: ${requestedProf.supportedVehicleTypes.join(', ')}).`
      });
    }
    const compat = evaluateMechanicCompatibility({
      equipment: requestedProf.equipment || [],
      skills: requestedProf.skills || [],
      problemTypes: resolvedProblemTypes,
      requiredEquipment
    });
    if (!compat.compatible) {
      return res.status(400).json({
        success: false,
        code: 'INCOMPATIBLE_MECHANIC',
        message: !compat.hasRequiredEquipment
          ? `Mechanic ${requestedMech.name} lacks required equipment for this breakdown (missing: ${compat.missingEquipment.slice(0, 3).join(', ')}).`
          : `Mechanic ${requestedMech.name} does not list compatible skills/tools for '${resolvedProblem.replace(/_/g, ' ')}'.`
      });
    }
    const preCheckCoords = validateCoordinates(requestedProf.currentLat, requestedProf.currentLng);
    if (!preCheckCoords.valid) {
      return res.status(422).json({
        success: false,
        code: 'INVALID_MECHANIC_COORDINATES',
        message: 'Selected mechanic does not have valid GPS coordinates configured.'
      });
    }
    const straightKm = calculateDistanceKm(preCheckCoords.lat!, preCheckCoords.lng!, resolvedLat, resolvedLng);
    const effectiveRadius = requestedProf.serviceRadiusKm || 15;
    if (straightKm > effectiveRadius) {
      return res.status(400).json({
        success: false,
        code: 'OUTSIDE_SERVICE_RADIUS',
        message: `Selected mechanic ${requestedMech.name} is ${straightKm} km away, which exceeds their ${effectiveRadius} km service radius.`
      });
    }
  } else {
    const matchOutcome = await findMatchingMechanics({
      customerLat: resolvedLat,
      customerLng: resolvedLng,
      vehicleType: vehicle.type,
      problemType: resolvedProblem,
      problemTypes: resolvedProblemTypes,
      requiredEquipment
    });

    if (matchOutcome.matches.length === 0) {
      return res.status(409).json({
        success: false,
        code: 'NO_MECHANIC_AVAILABLE',
        message: matchOutcome.fallbackReason || 'No suitable mechanic is currently available.',
        suggestions: matchOutcome.suggestions,
        counts: matchOutcome.counts
      });
    }
    mechanicId = matchOutcome.matches[0].mechanicId;
  }

  const mechanic = db.getUser(mechanicId)!;
  const mechanicProfile = db.getMechanicProfile(mechanicId)!;

  // Validate mechanic coordinates (never silently substitute customer coordinates!)
  const mechCoordCheck = validateCoordinates(mechanicProfile.currentLat, mechanicProfile.currentLng);
  if (!mechCoordCheck.valid) {
    return res.status(422).json({
      success: false,
      message: 'Selected mechanic does not have valid GPS coordinates configured.'
    });
  }
  const mechLat = mechCoordCheck.lat!;
  const mechLng = mechCoordCheck.lng!;

  const route = await calculateRouteAndEta(mechLat, mechLng, resolvedLat, resolvedLng);

  const baseService = mechanicProfile.baseServiceFee || 150;
  const travelCharge = Math.round(route.roadDistanceKm * 25);
  const labourEst = aiDiagnosis?.estimatedCost?.labour || 250;
  const partsEst = aiDiagnosis?.estimatedCost?.parts || 0;
  const total = baseService + travelCharge + labourEst + partsEst;

  const { checklist, missingEquipment } = buildEquipmentChecklist(
    requiredEquipment,
    mechanicProfile.equipment
  );

  const bookingId = db.getNextBookingId();
  const now = new Date().toISOString();

  const newBooking: Booking = {
    id: bookingId,
    customerId,
    customerName: customer.name,
    customerPhone: customer.phone,
    mechanicId,
    mechanicName: mechanic.name,
    mechanicPhone: mechanic.phone,
    mechanicAvatar: mechanic.avatar,
    vehicleId: vehicle.id,
    vehicleInfo: {
      type: vehicle.type,
      make: vehicle.make,
      model: vehicle.model,
      regNo: vehicle.regNo,
      fuelType: vehicle.fuelType
    },
    problemType: resolvedProblem,
    problemTypes: resolvedProblemTypes,
    problemDescription: resolvedDescription,
    voiceNoteUrl,
    mediaUrls: Array.isArray(mediaUrls) ? mediaUrls : [],
    customerLat: resolvedLat,
    customerLng: resolvedLng,
    customerAddress: resolvedAddress,
    locationAccuracyMeters: locationAccuracyMeters !== undefined ? Number(locationAccuracyMeters) : undefined,
    locationSource: locationSource || 'gps',
    locationUpdatedAt: locationUpdatedAt || now,
    mechanicLat: mechLat,
    mechanicLng: mechLng,
    mechanicLocationUpdatedAt: mechanicProfile.lastLocationUpdatedAt,
    mechanicGpsStatus: getGpsFreshnessStatus(mechanicProfile.lastLocationUpdatedAt),
    status: 'requested',
    timeline: [
      {
        status: 'requested',
        timestamp: now,
        note: `Breakdown request logged. Equipment checklist (${checklist.length} items) dispatched to ${mechanic.name}.`,
        updatedBy: caller.id,
        actorRole: caller.role
      }
    ],
    aiDiagnosis: aiDiagnosis || {
      id: `diag-${Date.now()}`,
      problemType: resolvedProblem,
      problemTypes: resolvedProblemTypes,
      problemTitle: `${(resolvedProblem || 'breakdown').replace(/_/g, ' ').toUpperCase()}`,
      possibleCauses: ['Mechanical fatigue / electrical disruption'],
      severity: 'medium',
      recommendedService: 'Comprehensive On-Site Inspection',
      requiredEquipment,
      estimatedCost: { baseService, travel: travelCharge, labour: labourEst, parts: partsEst, totalMin: total, totalMax: Math.round(total * 1.3) },
      estimatedTimeMinutes: 30,
      safeChecks: ['Ensure hazard warning lights are flashing.'],
      disclaimer: 'AI-generated assessment.'
    },
    spareParts: [],
    additionalCharges: [],
    pricing: {
      baseService,
      travelCharge,
      labour: labourEst,
      parts: partsEst,
      additionalCharges: 0,
      total,
      isFinal: false
    },
    etaMinutes: route.etaMinutes,
    distanceKm: route.roadDistanceKm,
    straightLineDistanceKm: route.straightLineDistanceKm,
    roadDistanceKm: route.roadDistanceKm,
    distanceSource: route.distanceSource,
    etaSource: route.etaSource,
    routeGeometry: route.routeGeometry,
    equipmentChecklist: checklist,
    equipmentConfirmed: false,
    missingEquipment,
    createdAt: now,
    updatedAt: now
  };

  try {
    await db.createBooking(newBooking);
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({
      success: false,
      message: err?.message || 'Failed to persist booking to database.'
    });
  }

  res.status(201).json({
    success: true,
    booking: enrichBookingWithLiveTelemetry(newBooking),
    routingWarning: route.routingError
  });
});

// Mechanic pre-dispatch equipment confirmation
router.post('/:id/confirm-equipment', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const caller = req.user!;
  const booking = db.getBooking(id);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }
  if (caller.role !== 'admin' && booking.mechanicId !== caller.id) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Only the assigned mechanic can confirm equipment.'
    });
  }

  const { confirmedItems, acknowledgeMissing } = req.body;
  if (!Array.isArray(confirmedItems)) {
    return res.status(400).json({
      success: false,
      message: 'confirmedItems array is required.'
    });
  }

  const now = new Date().toISOString();
  const baseList: EquipmentChecklistItem[] =
    booking.equipmentChecklist ||
    (booking.aiDiagnosis?.requiredEquipment || []).map(name => ({
      name,
      confirmed: false,
      availableInInventory: true
    }));

  const confirmedSet = new Set(confirmedItems.map((s: string) => s.toLowerCase()));
  const updatedChecklist = baseList.map(item => {
    const isChecked = confirmedSet.has(item.name.toLowerCase());
    return {
      ...item,
      confirmed: isChecked,
      confirmedAt: isChecked ? now : item.confirmedAt
    };
  });

  const unconfirmed = updatedChecklist.filter(item => !item.confirmed).map(item => item.name);
  if (unconfirmed.length > 0 && !acknowledgeMissing) {
    return res.status(400).json({
      success: false,
      code: 'MISSING_EQUIPMENT_UNCONFIRMED',
      message: `Equipment not confirmed: ${unconfirmed.join(', ')}. Confirm all required tools or acknowledge missing items before dispatch.`,
      missingEquipment: unconfirmed
    });
  }

  try {
    const updated = await db.updateBooking(id, {
      equipmentChecklist: updatedChecklist,
      equipmentConfirmed: unconfirmed.length === 0 || Boolean(acknowledgeMissing),
      equipmentConfirmedAt: now,
      missingEquipment: unconfirmed
    });

    res.json({ success: true, booking: enrichBookingWithLiveTelemetry(updated!) });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to persist equipment confirmation.' });
  }
});

// Update booking status (supports both PATCH and PUT with strict transition validation)
const handleStatusUpdate = async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const caller = req.user!;
  const { status, note, mechanicLat, mechanicLng, equipmentConfirmed, confirmedEquipment } = req.body;

  if (!status || !isValidBookingStatus(status)) {
    return res.status(400).json({
      success: false,
      message: `Invalid booking status '${status}'.`
    });
  }

  const booking = db.getBooking(id);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }

  if (!canAccessBooking(caller, booking)) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: You are not authorized to update this booking.'
    });
  }

  // Customers may only cancel their own active booking
  if (caller.role === 'customer' && status !== 'cancelled') {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Customers can only cancel a booking; repair milestones must be updated by the assigned mechanic.'
    });
  }

  if (!isValidStatusTransition(booking.status, status as BookingStatus)) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_STATUS_TRANSITION',
      message: `Invalid status transition from '${booking.status}' to '${status}'.`
    });
  }

  // Prevent conflicting assignment when mechanic accepts a booking
  if (status === 'accepted') {
    const conflicting = db.getActiveBookingForMechanic(booking.mechanicId, id);
    if (conflicting) {
      return res.status(409).json({
        success: false,
        code: 'CONFLICTING_ASSIGNMENT',
        message: `Cannot accept booking ${id}: mechanic already has active booking ${conflicting.id}.`
      });
    }
  }

  // Enforce equipmentConfirmed === true before dispatch (never trust frontend-only checks)
  let isEquipmentConfirmed = booking.equipmentConfirmed === true;

  if (Array.isArray(confirmedEquipment) && equipmentConfirmed !== false) {
    const now = new Date().toISOString();
    const baseList = booking.equipmentChecklist || [];
    const confirmedSet = new Set(confirmedEquipment.map((s: string) => String(s).toLowerCase()));
    const updatedChecklist = baseList.map(item => {
      const checked = confirmedSet.has(item.name.toLowerCase());
      return {
        ...item,
        confirmed: checked,
        confirmedAt: checked ? now : item.confirmedAt
      };
    });
    const unconfirmed = updatedChecklist.filter(item => !item.confirmed).map(item => item.name);
    if (equipmentConfirmed === true && (unconfirmed.length === 0 || req.body.acknowledgeMissing === true)) {
      try {
        await db.updateBooking(id, {
          equipmentChecklist: updatedChecklist,
          equipmentConfirmed: true,
          equipmentConfirmedAt: now,
          missingEquipment: unconfirmed
        });
        isEquipmentConfirmed = true;
      } catch (err: any) {
        const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
        return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to persist equipment update.' });
      }
    }
  }

  if ((status === 'en_route' || status === 'travelling') && !isEquipmentConfirmed) {
    return res.status(400).json({
      success: false,
      code: 'EQUIPMENT_NOT_CONFIRMED',
      message: 'Equipment checklist must be confirmed (equipmentConfirmed === true) before dispatching.'
    });
  }

  // Validate mechanic coordinates if supplied
  let validMechCoords: { lat: number; lng: number } | null = null;
  if (mechanicLat !== undefined || mechanicLng !== undefined) {
    const check = validateCoordinates(mechanicLat, mechanicLng);
    if (!check.valid) {
      return res.status(400).json({
        success: false,
        message: check.error || 'Invalid mechanic coordinates.'
      });
    }
    validMechCoords = { lat: check.lat!, lng: check.lng! };
  }

  let updated: Booking | undefined;
  try {
    updated = await db.updateBookingStatus(id, status as BookingStatus, note, {
      id: caller.id,
      role: caller.role
    });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 400;
    return res.status(statusCode).json({ success: false, message: err.message });
  }

  if (!updated) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }

  if (validMechCoords) {
    const now = new Date().toISOString();
    const route = await calculateRouteAndEta(
      validMechCoords.lat,
      validMechCoords.lng,
      updated.customerLat,
      updated.customerLng,
      ['en_route', 'travelling', 'arrived'].includes(status) ? 0 : 2
    );
    try {
      updated = (await db.updateBooking(id, {
        mechanicLat: validMechCoords.lat,
        mechanicLng: validMechCoords.lng,
        mechanicLocationUpdatedAt: now,
        mechanicGpsStatus: 'live',
        straightLineDistanceKm: route.straightLineDistanceKm,
        roadDistanceKm: route.roadDistanceKm,
        distanceKm: route.roadDistanceKm,
        etaMinutes: status === 'arrived' ? 0 : route.etaMinutes,
        distanceSource: route.distanceSource,
        etaSource: route.etaSource,
        routeGeometry: route.routeGeometry
      })) || updated;
    } catch (err: any) {
      const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
      return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to persist mechanic coordinates.' });
    }
    await db.updateMechanicProfile(updated.mechanicId, {
      currentLat: validMechCoords.lat,
      currentLng: validMechCoords.lng,
      lastLocationUpdatedAt: now,
      gpsStatus: 'live'
    }).catch(() => {});
  }

  res.json({ success: true, booking: enrichBookingWithLiveTelemetry(updated) });
};

router.patch('/:id/status', authenticateToken, handleStatusUpdate);
router.put('/:id/status', authenticateToken, handleStatusUpdate);

// Add spare part to booking (assigned mechanic or admin)
router.post('/:id/spare-parts', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const caller = req.user!;
  const booking = db.getBooking(id);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }
  if (caller.role !== 'admin' && booking.mechanicId !== caller.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Only assigned mechanic can add spare parts.' });
  }
  if (booking.status === 'payment_completed' || booking.status === 'cancelled') {
    return res.status(400).json({ success: false, message: `Cannot add spare parts after booking is '${booking.status}'.` });
  }

  const { name, quantity, price } = req.body;
  if (!name || price === undefined || !Number.isFinite(Number(price)) || Number(price) <= 0) {
    return res.status(400).json({ success: false, message: 'Valid part name and positive price are required' });
  }

  const part: SparePart = {
    name: String(name).trim(),
    quantity: Math.max(1, Number(quantity) || 1),
    price: Number(price)
  };

  try {
    const updated = await db.addSparePartToBooking(id, part);
    res.json({ success: true, booking: enrichBookingWithLiveTelemetry(updated!) });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to persist spare part.' });
  }
});

// Request additional charge (assigned mechanic or admin)
router.post('/:id/additional-charge', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const caller = req.user!;
  const booking = db.getBooking(id);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }
  if (caller.role !== 'admin' && booking.mechanicId !== caller.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Only assigned mechanic can request additional charges.' });
  }
  if (booking.status === 'payment_completed' || booking.status === 'cancelled') {
    return res.status(400).json({ success: false, message: `Cannot request additional charges after booking is '${booking.status}'.` });
  }

  const { description, amount } = req.body;
  if (!description || amount === undefined || !Number.isFinite(Number(amount)) || Number(amount) <= 0) {
    return res.status(400).json({ success: false, message: 'Description and positive amount are required' });
  }

  const charge: AdditionalCharge = {
    id: `chg-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    description: String(description).trim(),
    amount: Number(amount),
    approvedByCustomer: false,
    requestedAt: new Date().toISOString()
  };

  try {
    const updated = await db.addAdditionalChargeToBooking(id, charge);
    res.json({ success: true, booking: enrichBookingWithLiveTelemetry(updated!), charge });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to persist additional charge.' });
  }
});

// Customer approves or rejects additional charge
router.post('/:id/approve-charge', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const caller = req.user!;
  const booking = db.getBooking(id);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }
  if (caller.role !== 'admin' && booking.customerId !== caller.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Only the booking customer can approve charges.' });
  }
  if (booking.status === 'payment_completed' || booking.status === 'cancelled') {
    return res.status(400).json({ success: false, message: `Cannot approve charges after booking is '${booking.status}'.` });
  }

  const { chargeId, approved } = req.body;
  if (!chargeId || typeof approved !== 'boolean') {
    return res.status(400).json({ success: false, message: 'chargeId and approved boolean are required' });
  }

  try {
    const updated = await db.approveAdditionalCharge(id, chargeId, approved);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Charge not found' });
    }
    res.json({ success: true, booking: enrichBookingWithLiveTelemetry(updated) });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to persist charge decision.' });
  }
});

// Update pricing and notes (assigned mechanic or admin)
router.patch('/:id/pricing', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const caller = req.user!;
  const booking = db.getBooking(id);
  if (!booking) {
    return res.status(404).json({ success: false, message: 'Booking not found' });
  }
  if (caller.role !== 'admin' && booking.mechanicId !== caller.id) {
    return res.status(403).json({ success: false, message: 'Forbidden: Only assigned mechanic can update pricing and notes.' });
  }
  if (booking.status === 'payment_completed' || booking.status === 'cancelled') {
    return res.status(400).json({ success: false, message: `Cannot modify pricing after booking is '${booking.status}'.` });
  }

  const { baseService, travelCharge, labour, parts, workPerformed, mechanicDiagnosisNotes, isFinal } = req.body;

  const pricingUpdates: any = {};
  const numericFields: Array<[string, unknown]> = [
    ['baseService', baseService],
    ['travelCharge', travelCharge],
    ['labour', labour],
    ['parts', parts]
  ];
  for (const [field, val] of numericFields) {
    if (val !== undefined) {
      const parsed = Number(val);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return res.status(400).json({ success: false, message: `${field} must be a valid non-negative number.` });
      }
      pricingUpdates[field] = parsed;
    }
  }
  if (isFinal !== undefined) pricingUpdates.isFinal = Boolean(isFinal);

  try {
    const updated = await db.updateBookingPricing(id, pricingUpdates, workPerformed, mechanicDiagnosisNotes);
    res.json({ success: true, booking: enrichBookingWithLiveTelemetry(updated!) });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to persist pricing update.' });
  }
});

export default router;
