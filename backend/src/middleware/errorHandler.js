import { env } from '../config/env.js';

export const notFoundHandler = (req, res) => {
  res.status(404).json({
    error: 'Not Found',
    message: `Route ${req.method} ${req.originalUrl} does not exist.`,
  });
};

// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, next) => {
  let statusCode = err.statusCode || err.status || 500;
  let errorName = err.name || 'InternalServerError';
  let message = err.message || 'An unexpected error occurred.';

  if (err.code === 11000) {
    statusCode = 409;
    errorName = 'ConflictError';
    const field = Object.keys(err.keyPattern || {})[0] || 'field';
    message = `A record with this ${field} already exists.`;
  } else if (err.name === 'ValidationError' && err.errors) {
    statusCode = 400;
    const firstErr = Object.values(err.errors)[0];
    message = firstErr?.message || message;
  } else if (err.name === 'CastError') {
    statusCode = 400;
    errorName = 'ValidationError';
    message = `Invalid value for ${err.path || 'parameter'}.`;
  }

  const response = {
    error: errorName,
    message,
  };

  if (env.nodeEnv !== 'production' && err.stack && statusCode >= 500) {
    response.stack = err.stack;
  }

  res.status(statusCode).json(response);
};
