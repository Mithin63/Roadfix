import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { db } from '../services/db';
import { User } from '../types';

const KNOWN_WEAK_SECRETS = new Set([
  'roadfix-super-secret-jwt-key-2026',
  'replace-with-strong-random-secret',
  'secret',
  'changeme'
]);

let ephemeralDevSecret: string | null = null;
let warnedDevSecret = false;

export function assertJwtSecretConfigured(): string {
  const envSecret = process.env.JWT_SECRET?.trim();
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd) {
    if (!envSecret) {
      throw new Error(
        'FATAL: JWT_SECRET environment variable is missing in production. Add JWT_SECRET (min 16 characters) in Render Dashboard -> Environment and redeploy.'
      );
    }
    if (KNOWN_WEAK_SECRETS.has(envSecret)) {
      throw new Error(
        'FATAL: JWT_SECRET is still set to a blocked default/placeholder value. Replace JWT_SECRET in Render Dashboard -> Environment with a unique random secret (min 16 characters).'
      );
    }
    if (envSecret.length < 16) {
      throw new Error(
        `FATAL: JWT_SECRET is too short (${envSecret.length} chars). Set JWT_SECRET in Render Dashboard -> Environment to at least 16 characters.`
      );
    }
    return envSecret;
  }

  if (envSecret && envSecret.length >= 8) {
    return envSecret;
  }

  if (!ephemeralDevSecret) {
    ephemeralDevSecret = crypto.randomBytes(32).toString('hex');
  }
  if (!warnedDevSecret) {
    warnedDevSecret = true;
    console.warn('⚠️ JWT_SECRET not set in development; using ephemeral per-process secret.');
  }
  return ephemeralDevSecret;
}

export function getJwtSecret(): string {
  return assertJwtSecretConfigured();
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: 'customer' | 'mechanic' | 'admin';
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

export const sanitizeUser = <T extends Partial<User>>(user: T): Omit<T, 'password'> => {
  const { password: _password, ...safe } = user;
  return safe;
};

export const generateToken = (user: { id: string; email: string; role: string }): string => {
  return jwt.sign(
    {
      id: user.id,
      email: user.email.toLowerCase(),
      role: user.role
    },
    getJwtSecret(),
    { expiresIn: '30d' }
  );
};

export const authenticateToken = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required. Please sign in to access this resource.'
    });
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret()) as AuthenticatedUser;
    const dbUser = db.getUser(decoded.id);
    if (!dbUser) {
      return res.status(401).json({
        success: false,
        message: 'Authenticated account no longer exists. Please sign in again.'
      });
    }
    if (dbUser.isBlocked) {
      return res.status(403).json({
        success: false,
        message: 'This account has been suspended by administration.'
      });
    }

    req.user = {
      id: dbUser.id,
      email: dbUser.email,
      role: dbUser.role
    };
    return next();
  } catch {
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired authentication session. Please sign in again.'
    });
  }
};

export const optionalAuth = (
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (token) {
    try {
      const decoded = jwt.verify(token, getJwtSecret()) as AuthenticatedUser;
      const dbUser = db.getUser(decoded.id);
      if (dbUser && !dbUser.isBlocked) {
        req.user = {
          id: dbUser.id,
          email: dbUser.email,
          role: dbUser.role
        };
      }
    } catch {
      // Ignore invalid token for optional auth
    }
  }
  next();
};

export const requireRole = (allowedRoles: Array<'customer' | 'mechanic' | 'admin'>) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required.'
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Forbidden: This resource requires one of [${allowedRoles.join(', ')}] permissions.`
      });
    }

    next();
  };
};
