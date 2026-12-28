import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { db, DatabasePersistenceError } from '../services/db';
import { getDatabaseStatus } from '../config/database';
import { User } from '../types';
import {
  generateToken,
  authenticateToken,
  requireRole,
  sanitizeUser,
  AuthenticatedRequest
} from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';
import {
  validateCoordinates,
  validateAddressMatchesCoordinates
} from '../services/routingService';

const router = Router();

const loginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  keyPrefix: 'auth-login',
  keyGenerator: (req) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : 'anon';
    return `${ip}:${email}`;
  },
  message: 'Too many login attempts for this account. Please wait 15 minutes before trying again.'
});

const resetPasswordRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  keyPrefix: 'auth-reset',
  keyGenerator: (req) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : 'anon';
    return `${ip}:${email}`;
  },
  message: 'Too many password reset attempts. Please wait 15 minutes before trying again.'
});

const registerRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 20,
  keyPrefix: 'auth-register',
  message: 'Too many registration attempts from this IP. Please try again later.'
});

// Demo users endpoint disabled - direct demo logins are not permitted
router.get('/demo-users', (_req: Request, res: Response) => {
  res.status(403).json({
    success: false,
    message: 'Direct demo logins are disabled. Only registered accounts in the database can sign in.'
  });
});

// Login - Authenticates against registered users in the database using bcrypt & JWT
router.post('/login', loginRateLimiter, async (req: Request, res: Response) => {
  const { email, password } = req.body;
  if (!email || !email.trim()) {
    return res.status(400).json({ success: false, message: 'Email address is required.' });
  }

  if (!password || !password.trim()) {
    return res.status(400).json({ success: false, message: 'Password is required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const user = db.getUserByEmail(normalizedEmail);
  if (!user) {
    return res.status(401).json({
      success: false,
      message: 'Invalid email or password.'
    });
  }

  if (user.isBlocked) {
    return res.status(403).json({
      success: false,
      message: 'This account has been suspended by administration.'
    });
  }

  const inputPass = password.trim();
  let passwordMatches = false;

  if (user.password) {
    if (user.password.startsWith('$2a$') || user.password.startsWith('$2b$')) {
      passwordMatches = bcrypt.compareSync(inputPass, user.password);
    } else {
      passwordMatches = inputPass === user.password;
      if (passwordMatches) {
        const upgradedHash = bcrypt.hashSync(inputPass, 10);
        await db.updateUser(user.id, { password: upgradedHash }).catch(() => {});
      }
    }
  }

  if (!passwordMatches) {
    return res.status(401).json({
      success: false,
      message: 'Invalid email or password.'
    });
  }

  let profile = undefined;
  if (user.role === 'mechanic') {
    profile = db.getMechanicProfile(user.id);
  }

  const token = generateToken({
    id: user.id,
    email: user.email,
    role: user.role
  });

  res.json({
    success: true,
    token,
    user: {
      ...sanitizeUser(user),
      profile
    }
  });
});

// Reset password for registered account (uniform response prevents account enumeration)
router.post('/reset-password', resetPasswordRateLimiter, async (req: Request, res: Response) => {
  const { email, phone, newPassword } = req.body;
  if (!email || !email.trim()) {
    return res.status(400).json({ success: false, message: 'Email address is required.' });
  }
  if (!phone || !String(phone).trim()) {
    return res.status(400).json({ success: false, message: 'Registered phone number verification is required.' });
  }
  if (!newPassword || newPassword.trim().length < 4) {
    return res.status(400).json({ success: false, message: 'New password must be at least 4 characters long.' });
  }

  const genericFailureMessage = 'Unable to verify account details. Please check your email and registered phone number.';
  const user = db.getUserByEmail(email.trim().toLowerCase());
  const normalizeDigits = (s: string) => s.replace(/\D/g, '');
  const expectedDigits = normalizeDigits(user?.phone || '');
  const providedDigits = normalizeDigits(String(phone));

  const phoneVerified =
    Boolean(user) &&
    providedDigits.length >= 4 &&
    expectedDigits.length >= 4 &&
    expectedDigits.endsWith(providedDigits.slice(-4));

  if (!user || !phoneVerified) {
    return res.status(400).json({
      success: false,
      message: genericFailureMessage
    });
  }

  const hashedPassword = bcrypt.hashSync(newPassword.trim(), 10);
  try {
    await db.updateUser(user.id, { password: hashedPassword });
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to update password.' });
  }

  return res.json({ success: true, message: 'Password updated successfully! You can now log in.' });
});

// Register - Registers new user directly into the database with bcrypt & JWT
router.post('/register', registerRateLimiter, async (req: Request, res: Response) => {
  const {
    name,
    email,
    phone,
    role,
    password,
    address,
    lat,
    lng,
    vehicleType,
    vehicleMake,
    vehicleModel,
    vehicleYear,
    vehicleRegNo,
    vehicleFuelType,
    color,
    skills,
    workshopName,
    supportedVehicleTypes,
    equipment,
    serviceRadiusKm
  } = req.body;

  if (!name || !name.trim()) {
    return res.status(400).json({ success: false, message: 'Full name is required.' });
  }
  if (!email || !email.trim()) {
    return res.status(400).json({ success: false, message: 'Valid email address is required.' });
  }
  if (!phone || !phone.trim()) {
    return res.status(400).json({ success: false, message: 'Phone number is required.' });
  }
  if (!password || !password.trim()) {
    return res.status(400).json({ success: false, message: 'Password is required to secure your account.' });
  }
  if (password.trim().length < 4) {
    return res.status(400).json({ success: false, message: 'Password must be at least 4 characters long.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const existing = db.getUserByEmail(normalizedEmail);
  if (existing) {
    return res.status(409).json({
      success: false,
      code: 'DUPLICATE_EMAIL',
      message: 'An account with this email already exists. Please sign in instead.'
    });
  }

  const existingPhone = db.getUserByPhone(phone.trim());
  if (existingPhone) {
    return res.status(409).json({
      success: false,
      code: 'DUPLICATE_PHONE',
      message: 'An account with this phone number already exists. Please sign in instead.'
    });
  }

  let resolvedLat: number | undefined;
  let resolvedLng: number | undefined;
  const hasAnyCoordInput = lat !== undefined || lng !== undefined;

  if (hasAnyCoordInput) {
    const coordCheck = validateCoordinates(lat, lng);
    if (!coordCheck.valid) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_COORDINATES',
        message: coordCheck.error || 'Submitted GPS coordinates are invalid.'
      });
    }
    resolvedLat = coordCheck.lat!;
    resolvedLng = coordCheck.lng!;

    if (address && String(address).trim()) {
      const addrCheck = await validateAddressMatchesCoordinates(
        String(address).trim(),
        resolvedLat,
        resolvedLng
      );
      if (!addrCheck.valid) {
        return res.status(400).json({
          success: false,
          code: 'LOCATION_ADDRESS_MISMATCH',
          message: addrCheck.error || 'Submitted address does not match GPS coordinates.'
        });
      }
    }
  }

  const hashedPassword = bcrypt.hashSync(password.trim(), 10);
  const selectedRole = role === 'mechanic' ? 'mechanic' : 'customer';
  const id = `${selectedRole.substring(0, 4)}-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;

  const newUser: User = {
    id,
    email: normalizedEmail,
    password: hashedPassword,
    name: name.trim(),
    phone: phone.trim(),
    role: selectedRole,
    avatar: selectedRole === 'mechanic'
      ? 'https://images.unsplash.com/photo-1622253692010-333f2da6031d?auto=format&fit=crop&w=200&q=80'
      : 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=200&q=80',
    address: address?.trim() || 'Location pending GPS verification',
    ...(resolvedLat !== undefined && resolvedLng !== undefined
      ? { lat: resolvedLat, lng: resolvedLng }
      : {}),
    createdAt: new Date().toISOString(),
    isBlocked: false
  };

  try {
    await db.createUser(newUser);
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({
      success: false,
      message: err?.message || 'Failed to persist registered account.'
    });
  }

  if (selectedRole === 'customer' && vehicleMake && vehicleModel && vehicleRegNo) {
    try {
      await db.addVehicle({
        id: `veh-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
        customerId: newUser.id,
        type: vehicleType || 'car',
        make: vehicleMake.trim(),
        model: vehicleModel.trim(),
        year: Number(vehicleYear) || new Date().getFullYear(),
        regNo: vehicleRegNo.trim().toUpperCase(),
        fuelType: vehicleFuelType || 'petrol',
        color: color || 'White'
      });
    } catch (err: any) {
      const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
      return res.status(statusCode).json({
        success: false,
        message: err?.message || 'Failed to persist initial vehicle.'
      });
    }
  }

  if (selectedRole === 'mechanic') {
    try {
      await db.updateMechanicProfile(id, {
        userId: id,
        workshopName: workshopName?.trim() || `${name.trim()}'s Roadfix Mobile Care`,
        experienceYears: 4,
        rating: 5.0,
        reviewCount: 0,
        isVerified: false,
        verificationDocs: {
          idProof: 'Pending-Upload',
          drivingLicense: 'Pending-Upload',
          status: 'pending'
        },
        skills: Array.isArray(skills) && skills.length > 0
          ? skills
          : ['Battery Jumpstart', 'Tyre Puncture & Replacement', 'Brake Repair', 'Emergency Fuel Delivery', 'Engine Diagnostics'],
        supportedVehicleTypes: Array.isArray(supportedVehicleTypes) && supportedVehicleTypes.length > 0
          ? supportedVehicleTypes
          : ['car', 'suv', 'bike', 'scooter', 'auto'],
        equipment: Array.isArray(equipment) && equipment.length > 0
          ? equipment
          : ['Hydraulic Jack', 'Air Compressor', 'Tyre Inflator', 'Tubeless Puncture Kit', 'Heavy Spanner Set', 'Jumper Cables', 'Portable Jump Starter Pack', 'OBD2 Scanner'],
        isOnline: resolvedLat !== undefined && resolvedLng !== undefined,
        serviceRadiusKm: Number(serviceRadiusKm) > 0 ? Number(serviceRadiusKm) : 15,
        hourlyRate: 350,
        baseServiceFee: 150,
        ...(resolvedLat !== undefined && resolvedLng !== undefined
          ? {
              currentLat: resolvedLat,
              currentLng: resolvedLng,
              lastLocationUpdatedAt: new Date().toISOString(),
              gpsStatus: 'live' as const
            }
          : {
              gpsStatus: 'disconnected' as const
            }),
        totalRepairs: 0,
        todayEarnings: 0,
        totalEarnings: 0,
        address: newUser.address || 'Location pending verification'
      });
    } catch (err: any) {
      const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
      return res.status(statusCode).json({
        success: false,
        message: err?.message || 'Failed to persist mechanic profile.'
      });
    }
  }

  const profile = selectedRole === 'mechanic' ? db.getMechanicProfile(id) : undefined;
  const token = generateToken({
    id: newUser.id,
    email: newUser.email,
    role: newUser.role
  });

  const dbStatus = getDatabaseStatus();

  res.status(201).json({
    success: true,
    message: dbStatus.mongoConnected
      ? 'Registered successfully in MongoDB!'
      : 'Registered in temporary local storage (MongoDB disconnected).',
    persistenceMode: dbStatus.persistenceMode,
    token,
    user: {
      ...sanitizeUser(newUser),
      profile
    }
  });
});

// Full list of all registered users in database (Admin only)
router.get('/registered-users', authenticateToken, requireRole(['admin']), (_req: Request, res: Response) => {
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

// Current user profile
router.get('/me', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user?.id;
  if (!userId) {
    return res.status(401).json({ success: false, message: 'Unauthenticated' });
  }

  const user = db.getUser(userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  const profile = user.role === 'mechanic' ? db.getMechanicProfile(user.id) : undefined;
  res.json({
    success: true,
    user: {
      ...sanitizeUser(user),
      profile
    }
  });
});

// Update profile (strictly self or admin)
router.put('/profile', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const caller = req.user!;
  const requestedId = req.body.id as string | undefined;
  const targetId = requestedId && caller.role === 'admin' ? requestedId : caller.id;

  if (requestedId && requestedId !== caller.id && caller.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Forbidden: Cannot update another user profile.' });
  }

  const { name, phone, address, avatar, workshopName, hourlyRate, baseServiceFee } = req.body;
  const updates: Partial<User> = {};
  if (name) updates.name = name;
  if (phone) updates.phone = phone;
  if (address) updates.address = address;
  if (avatar) updates.avatar = avatar;

  let updatedUser: User | undefined;
  try {
    updatedUser = await db.updateUser(targetId, updates);
  } catch (err: any) {
    const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
    return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to update profile.' });
  }

  if (!updatedUser) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  let profile = undefined;
  if (updatedUser.role === 'mechanic') {
    const profileUpdates: any = {};
    if (workshopName) profileUpdates.workshopName = workshopName;
    if (hourlyRate) profileUpdates.hourlyRate = Number(hourlyRate);
    if (baseServiceFee) profileUpdates.baseServiceFee = Number(baseServiceFee);
    try {
      profile = await db.updateMechanicProfile(targetId, profileUpdates);
    } catch (err: any) {
      const statusCode = err instanceof DatabasePersistenceError ? err.statusCode : 500;
      return res.status(statusCode).json({ success: false, message: err?.message || 'Failed to persist mechanic profile.' });
    }
  }

  res.json({
    success: true,
    message: 'Profile updated successfully',
    user: {
      ...sanitizeUser(updatedUser),
      profile
    }
  });
});

export default router;
