const helmet = require('helmet');

// Configure Helmet with strict security headers
const securityHeaders = helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: [
                "'self'",
                "'unsafe-inline'",
                "https://cdnjs.cloudflare.com",
                "https://apis.google.com",
                "https://www.gstatic.com"
            ],
            scriptSrcAttr: ["'unsafe-inline'"],
            styleSrc: [
                "'self'",
                "'unsafe-inline'",
                "https://fonts.googleapis.com"
            ],
            fontSrc: [
                "'self'",
                "https://fonts.gstatic.com"
            ],
            imgSrc: [
                "'self'",
                "data:",
                "https:",
                "https://www.gstatic.com"
            ],
            connectSrc: [
                "'self'",
                "https://identitytoolkit.googleapis.com",
                "https://securetoken.googleapis.com",
                "https://www.googleapis.com",
                "https://apis.google.com",
                "https://*.firebaseapp.com"
            ],
            frameSrc: [
                "'self'",
                "https://accounts.google.com",
                "https://*.firebaseapp.com"
            ],
            frameAncestors: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            objectSrc: ["'none'"]
        }
    },
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    xFrameOptions: { action: 'deny' },
    hsts: {
        maxAge: 31536000,
        includeSubDomains: true,
        preload: true
    }
});

/**
 * Strict same-origin verification for state-changing requests (CSRF & cross-origin defense).
 * No permissive CORS headers are emitted anywhere in the app.
 */
function enforceSameOrigin(req, res, next) {
    const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
    if (safeMethods.includes(req.method)) {
        return next();
    }

    const host = (req.get('host') || '').trim();
    const forwardedHost = (req.get('x-forwarded-host') || '').split(',')[0].trim();
    const origin = req.get('origin');
    const referer = req.get('referer');

    const checkUrlHost = (urlStr) => {
        try {
            const parsed = new URL(urlStr);
            return parsed.host === host || (Boolean(forwardedHost) && parsed.host === forwardedHost);
        } catch {
            return false;
        }
    };

    if (origin) {
        if (!checkUrlHost(origin)) {
            return res.status(403).json({ success: false, error: 'Cross-origin request blocked.' });
        }
    } else if (referer) {
        if (!checkUrlHost(referer)) {
            return res.status(403).json({ success: false, error: 'Invalid request referer.' });
        }
    }

    next();
}

/**
 * Sanitizes input strings to escape RegExp metacharacters and prevent ReDoS attacks.
 */
function sanitizeString(str) {
    if (typeof str !== 'string') return '';
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').trim();
}

/**
 * Strips null bytes and ASCII control characters (preserving newlines/tabs when allowed),
 * trims whitespace, and caps string length.
 */
function cleanInput(val, maxLen = 500, allowNewlines = false) {
    if (val === null || val === undefined) return '';
    let s = String(val).replace(/\0/g, '');
    s = allowNewlines
        ? s.replace(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
        : s.replace(/[\x00-\x1F\x7F]/g, ' ');
    s = s.trim();
    if (maxLen > 0 && s.length > maxLen) {
        s = s.slice(0, maxLen);
    }
    return s;
}

/**
 * Validates profile avatar URLs or base64 image data URIs to block javascript:/SVG XSS.
 */
function isSafeAvatarUrl(url) {
    if (!url) return true;
    const trimmed = String(url).trim();
    if (trimmed.length > 500000) return false; // cap ~500 KB
    if (/["'<>\\`]/.test(trimmed)) return false;
    if (/^https?:\/\/[^\s]+$/i.test(trimmed)) return true;
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) return true;
    return false;
}

/**
 * Recursively removes MongoDB '$' operators and prototype-pollution keys from objects.
 */
function sanitizeQuery(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    for (const key of Object.keys(obj)) {
        if (key.startsWith('$') || key === '__proto__' || key === 'constructor' || key === 'prototype') {
            delete obj[key];
        } else if (typeof obj[key] === 'object') {
            sanitizeQuery(obj[key]);
        }
    }
    return obj;
}

/**
 * Express middleware to sanitize request body and route params against NoSQL injection.
 */
function sanitizeRequestMiddleware(req, res, next) {
    if (req.body && typeof req.body === 'object') {
        sanitizeQuery(req.body);
    }
    if (req.params && typeof req.params === 'object') {
        sanitizeQuery(req.params);
    }
    next();
}

module.exports = {
    securityHeaders,
    enforceSameOrigin,
    sanitizeString,
    cleanInput,
    isSafeAvatarUrl,
    sanitizeQuery,
    sanitizeRequestMiddleware
};
