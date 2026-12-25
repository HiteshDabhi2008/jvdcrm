const rateLimit = require('express-rate-limit');

const sharedValidation = { forwardedHeader: false };

// Rate limiter for authentication routes (login / register) to prevent brute-force attacks
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 10, // Limit each IP to 10 auth attempts per 15 minutes
    standardHeaders: true,
    legacyHeaders: false,
    validate: sharedValidation,
    message: 'Too many authentication attempts. Please try again after 15 minutes.'
});

// General API rate limiter
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 200, // Limit each IP to 200 API requests per 15 minutes
    standardHeaders: true,
    legacyHeaders: false,
    validate: sharedValidation,
    message: { success: false, error: 'Too many requests, please slow down.' }
});

// Rate limiter for case write/lookup endpoints
const writeLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    validate: sharedValidation,
    message: 'Too many submissions, please try again shortly.'
});

module.exports = {
    authLimiter,
    apiLimiter,
    writeLimiter
};
