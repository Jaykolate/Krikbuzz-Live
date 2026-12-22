import mongoose from 'mongoose';
import { User, USER_ROLES } from '../models/user.model.js';
import { comparePassword, hashPassword, signAuthToken } from '../utils/auth.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;

const createHttpError = (statusCode, name, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.name = name;
  return err;
};

export const signup = async (req, res, next) => {
  try {
    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawName || rawName.length < 2) {
      throw createHttpError(400, 'ValidationError', 'Name must be at least 2 characters long.');
    }

    if (!rawEmail || !EMAIL_PATTERN.test(rawEmail)) {
      throw createHttpError(400, 'ValidationError', 'Please provide a valid email address.');
    }

    if (rawPassword.length < MIN_PASSWORD_LENGTH) {
      throw createHttpError(
        400,
        'ValidationError',
        `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`
      );
    }

    const existing = await User.findOne({ email: rawEmail });
    if (existing) {
      throw createHttpError(409, 'ConflictError', 'An account with this email already exists.');
    }

    const passwordHash = await hashPassword(rawPassword);

    // Public signup always assigns the 'fan' role; any client-supplied role is ignored.
    const user = await User.create({
      name: rawName,
      email: rawEmail,
      passwordHash,
      role: 'fan',
    });

    const token = signAuthToken(user);

    return res.status(201).json({
      token,
      user: user.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
};

export const login = async (req, res, next) => {
  try {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawEmail || !rawPassword) {
      throw createHttpError(400, 'ValidationError', 'Email and password are required.');
    }

    const user = await User.findOne({ email: rawEmail }).select('+passwordHash');
    if (!user) {
      throw createHttpError(401, 'Unauthorized', 'Invalid email or password.');
    }

    const isMatch = await comparePassword(rawPassword, user.passwordHash);
    if (!isMatch) {
      throw createHttpError(401, 'Unauthorized', 'Invalid email or password.');
    }

    const token = signAuthToken(user);

    return res.status(200).json({
      token,
      user: user.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
};

export const getCurrentUser = (req, res) => {
  return res.status(200).json({
    user: req.user.toSafeJSON(),
  });
};

export const getAdminStatus = (req, res) => {
  return res.status(200).json({
    status: 'ok',
    message: 'Admin access granted.',
    user: req.user.toSafeJSON(),
  });
};

export const updateUserRole = async (req, res, next) => {
  try {
    const { id } = req.params;
    const role = typeof req.body?.role === 'string' ? req.body.role.trim().toLowerCase() : '';

    if (!mongoose.isValidObjectId(id)) {
      throw createHttpError(400, 'ValidationError', 'Invalid user ID.');
    }

    if (!USER_ROLES.includes(role)) {
      throw createHttpError(
        400,
        'ValidationError',
        `Role must be one of: ${USER_ROLES.join(', ')}.`
      );
    }

    const user = await User.findByIdAndUpdate(
      id,
      { role },
      { new: true, runValidators: true }
    );

    if (!user) {
      throw createHttpError(404, 'NotFoundError', 'User not found.');
    }

    return res.status(200).json({
      user: user.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
};
