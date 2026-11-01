import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../services/db';
import { User } from '../types';
import { generateToken, authenticateToken, optionalAuth, AuthenticatedRequest } from '../middleware/auth';

const router = Router();

// Helper to strip password from user object before returning in API response
const sanitizeUser = (user: User) => {
  const { password, ...safeUser } = user;
  return safeUser;
};

// Demo users endpoint disabled - direct demo logins are not permitted
router.get('/demo-users', (_req: Request, res: Response) => {
  res.status(403).json({
    success: false,
    message: 'Direct demo logins are disabled. Only registered accounts in the database can sign in.'
  });
});

// Login - Authenticates against registered users in the database using bcrypt & JWT
router.post('/login', (req: Request, res: Response) => {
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
      message: 'No registered user found with this email. Please register your account first.'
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
      // Legacy unhashed password migration fallback
      passwordMatches = inputPass === user.password || inputPass.toLowerCase() === user.password.toLowerCase();
      if (passwordMatches) {
        // Transparently upgrade to bcrypt hash
        const upgradedHash = bcrypt.hashSync(inputPass, 10);
        db.updateUser(user.id, { password: upgradedHash });
      }
    }
  }

  if (!passwordMatches) {
    return res.status(401).json({
      success: false,
      message: 'Incorrect password. Please enter the password you registered with or use Reset Password.'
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

// Reset password for registered account
router.post('/reset-password', (req: Request, res: Response) => {
  const { email, newPassword } = req.body;
  if (!email || !email.trim()) {
    return res.status(400).json({ success: false, message: 'Email address is required.' });
  }
  if (!newPassword || newPassword.trim().length < 4) {
    return res.status(400).json({ success: false, message: 'New password must be at least 4 characters long.' });
  }
  const user = db.getUserByEmail(email.trim().toLowerCase());
  if (!user) {
    return res.status(404).json({ success: false, message: 'No registered user found with this email.' });
  }

  const hashedPassword = bcrypt.hashSync(newPassword.trim(), 10);
  db.updateUser(user.id, { password: hashedPassword });

  return res.json({ success: true, message: 'Password updated successfully! You can now log in.' });
});

// Register - Registers new user directly into the database with bcrypt & JWT
router.post('/register', (req: Request, res: Response) => {
  const {
    name,
    email,
    phone,
    role,
    password,
    address,
    vehicleType,
    vehicleMake,
    vehicleModel,
    vehicleYear,
    vehicleRegNo,
    vehicleFuelType,
    color,
    skills,
    workshopName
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
  const hashedPassword = bcrypt.hashSync(password.trim(), 10);

  // If user already exists, update their password and profile so they can seamlessly log in
  if (existing) {
    const updatedUser = db.updateUser(existing.id, {
      name: name.trim(),
      phone: phone.trim(),
      password: hashedPassword,
      address: address?.trim() || existing.address
    }) || existing;

    // Check or add vehicle only if actually provided
    if (role !== 'mechanic' && vehicleMake && vehicleModel && vehicleRegNo) {
      const custVehicles = db.getVehiclesByCustomer(existing.id);
      const alreadyHasVehicle = custVehicles.some(v => v.regNo.toLowerCase() === vehicleRegNo.trim().toLowerCase());
      if (!alreadyHasVehicle) {
        db.addVehicle({
          id: `veh-${Date.now()}`,
          customerId: existing.id,
          type: vehicleType || 'car',
          make: vehicleMake.trim(),
          model: vehicleModel.trim(),
          year: Number(vehicleYear) || new Date().getFullYear(),
          regNo: vehicleRegNo.trim().toUpperCase(),
          fuelType: vehicleFuelType || 'petrol',
          color: color || 'White'
        });
      }
    }

    const profile = updatedUser.role === 'mechanic' ? db.getMechanicProfile(updatedUser.id) : undefined;
    const token = generateToken({
      id: updatedUser.id,
      email: updatedUser.email,
      role: updatedUser.role
    });

    return res.json({
      success: true,
      message: 'Account updated and signed in successfully!',
      token,
      user: {
        ...sanitizeUser(updatedUser),
        profile
      }
    });
  }

  const selectedRole = role === 'mechanic' ? 'mechanic' : 'customer';
  const id = `${selectedRole.substring(0, 4)}-${Date.now()}`;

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
    address: address?.trim() || 'Mumbai Metro Area',
    lat: 19.0760,
    lng: 72.8777,
    createdAt: new Date().toISOString(),
    isBlocked: false
  };

  db.createUser(newUser);

  // If customer registered and provided their own vehicle details, save it to their account
  if (selectedRole === 'customer' && vehicleMake && vehicleModel && vehicleRegNo) {
    db.addVehicle({
      id: `veh-${Date.now()}`,
      customerId: newUser.id,
      type: vehicleType || 'car',
      make: vehicleMake.trim(),
      model: vehicleModel.trim(),
      year: Number(vehicleYear) || new Date().getFullYear(),
      regNo: vehicleRegNo.trim().toUpperCase(),
      fuelType: vehicleFuelType || 'petrol',
      color: color || 'White'
    });
  }

  // If mechanic registered, persist mechanic profile in database
  if (selectedRole === 'mechanic') {
    db.updateMechanicProfile(id, {
      userId: id,
      workshopName: workshopName?.trim() || `${name.trim()}'s Roadfix Mobile Care`,
      experienceYears: 4,
      rating: 5.0,
      reviewCount: 0,
      isVerified: true,
      verificationDocs: {
        idProof: 'Aadhaar-Verified.pdf',
        drivingLicense: 'DL-Commercial-Verified.pdf',
        status: 'verified'
      },
      skills: Array.isArray(skills) && skills.length > 0
        ? skills
        : ['Battery Jumpstart', 'Tyre Puncture & Replacement', 'Brake Repair', 'Emergency Fuel Delivery'],
      supportedVehicleTypes: ['car', 'bike', 'scooter'],
      equipment: ['Hydraulic Jack', 'Tyre Inflator', 'Heavy Spanner Set', 'Jumper Cables', 'OBD-II Scanner'],
      isOnline: true,
      serviceRadiusKm: 15,
      hourlyRate: 350,
      baseServiceFee: 150,
      currentLat: newUser.lat,
      currentLng: newUser.lng,
      totalRepairs: 0,
      todayEarnings: 0,
      totalEarnings: 0,
      address: newUser.address || 'Mumbai'
    });
  }

  const profile = selectedRole === 'mechanic' ? db.getMechanicProfile(id) : undefined;
  const token = generateToken({
    id: newUser.id,
    email: newUser.email,
    role: newUser.role
  });

  res.status(201).json({
    success: true,
    message: 'Registered successfully in Roadfix database!',
    token,
    user: {
      ...sanitizeUser(newUser),
      profile
    }
  });
});

// Full list of all registered users in database
router.get('/registered-users', (_req: Request, res: Response) => {
  const registrations = db.getRegisteredUsersDetails();
  // Sanitize passwords from registration list
  const sanitized = registrations.map(r => sanitizeUser(r));
  res.json({
    success: true,
    totalRegistered: sanitized.length,
    serverEngine: 'Node.js Express + MongoDB Atlas Layer',
    registrations: sanitized
  });
});

// Current user profile
router.get('/me', optionalAuth, (req: Request, res: Response) => {
  const userId = (req as AuthenticatedRequest).user?.id || (req.headers['x-user-id'] as string);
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

// Update profile
router.put('/profile', optionalAuth, (req: Request, res: Response) => {
  const userId = (req.body.id as string) || (req as AuthenticatedRequest).user?.id || (req.headers['x-user-id'] as string);
  if (!userId) {
    return res.status(401).json({ success: false, message: 'User ID is required' });
  }

  const { name, phone, address, avatar, workshopName, hourlyRate, baseServiceFee } = req.body;
  const updates: Partial<User> = {};
  if (name) updates.name = name;
  if (phone) updates.phone = phone;
  if (address) updates.address = address;
  if (avatar) updates.avatar = avatar;

  const updatedUser = db.updateUser(userId, updates);
  if (!updatedUser) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  let profile = undefined;
  if (updatedUser.role === 'mechanic') {
    const profileUpdates: any = {};
    if (workshopName) profileUpdates.workshopName = workshopName;
    if (hourlyRate) profileUpdates.hourlyRate = Number(hourlyRate);
    if (baseServiceFee) profileUpdates.baseServiceFee = Number(baseServiceFee);
    profile = db.updateMechanicProfile(userId, profileUpdates);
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
