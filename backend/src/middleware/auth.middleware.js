import { User } from '../models/user.model.js';
import { verifyAuthToken } from '../utils/auth.js';

export const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || '';
    const [scheme, token] = authHeader.split(' ');

    if (scheme !== 'Bearer' || !token) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Authentication token is missing or malformed.',
      });
    }

    let decoded;
    try {
      decoded = verifyAuthToken(token);
    } catch (err) {
      return res.status(401).json({
        error: 'Unauthorized',
        message:
          err.name === 'TokenExpiredError'
            ? 'Authentication token has expired.'
            : 'Invalid authentication token.',
      });
    }

    if (!decoded?.sub) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Invalid authentication token payload.',
      });
    }

    const user = await User.findById(decoded.sub);
    if (!user) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'User associated with this token no longer exists.',
      });
    }

    req.user = user;
    req.auth = decoded;
    return next();
  } catch (err) {
    return next(err);
  }
};

export const authorize = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Authentication is required.',
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'You do not have permission to access this resource.',
      });
    }

    return next();
  };
};
