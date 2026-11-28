import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { Request, Response, NextFunction } from 'express';
import { User } from './types';

// Extend Express Request to include user
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: number;
        username: string;
        email: string;
        role: 'admin' | 'user';
      };
    }
  }
}

// JWT_SECRET should be set in production via environment variable
const JWT_SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' 
    ? (() => { throw new Error('JWT_SECRET must be set in production environment'); })()
    : 'kraken-rf-dev-secret-do-not-use-in-production');
const SALT_ROUNDS = 10;
const ACCESS_TOKEN_TTL = '7d';
const REFRESH_TOKEN_TTL_DAYS = 30;

export async function hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, SALT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
    return bcrypt.compare(password, hash);
}

export function generateAccessToken(user: User): string {
    return jwt.sign(
        {
            id: user.id,
            username: user.username,
            email: user.email,
            role: user.role
        },
        JWT_SECRET,
        { expiresIn: ACCESS_TOKEN_TTL }
    );
}

export function generateRefreshToken(user: User): string {
    return jwt.sign(
        {
            id: user.id,
            tokenType: 'refresh'
        },
        JWT_SECRET,
        { expiresIn: `${REFRESH_TOKEN_TTL_DAYS}d` }
    );
}

// Backwards-compatible helper for existing calls
export function generateToken(user: User): string {
    return generateAccessToken(user);
}

export function verifyToken(token: string): any {
    try {
        return jwt.verify(token, JWT_SECRET);
    } catch (error) {
        return null;
    }
}

// Export JWT_SECRET for use in other modules if needed
export { JWT_SECRET };

// Callback to allow checking user status in database without circular dependency
let userStatusChecker: ((id: number) => Promise<boolean>) | null = null;

/**
 * Sets the callback function used to verify if a user is active (not deleted)
 * @param checker Async function that returns true if user is active, false otherwise
 */
export function setUserStatusChecker(checker: (id: number) => Promise<boolean>) {
    userStatusChecker = checker;
}

// Middleware to authenticate requests
export async function authenticateToken(req: Request, res: Response, next: NextFunction) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (!token) {
        return res.status(401).json({ error: 'Authentication required' });
    }

    const decoded = verifyToken(token);
    if (!decoded) {
        return res.status(403).json({ error: 'Invalid or expired token' });
    }

    // Verify user is still active in database if checker is provided
    if (userStatusChecker) {
        try {
            const isActive = await userStatusChecker(decoded.id);
            if (!isActive) {
                return res.status(401).json({ error: 'User account is disabled or deleted' });
            }
        } catch (error) {
            console.error('[AUTH] User status check failed:', error);
            return res.status(500).json({ error: 'Internal server error during authentication' });
        }
    }

    req.user = decoded;
    next();
}

// Middleware to check admin role
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
    const user = req.user;
    if (!user || user.role !== 'admin') {
        return res.status(403).json({ error: 'Admin access required' });
    }
    next();
}
