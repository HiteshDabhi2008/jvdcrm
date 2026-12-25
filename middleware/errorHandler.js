/**
 * Enhanced error handler - sanitizes output to prevent information disclosure
 * Provides generic user-friendly messages while logging minimal internal details
 */
function errorHandler(err, req, res, next) {
    // Log minimal internal details only (no stack traces in production)
    const isProduction = process.env.NODE_ENV === 'production';
    const timestamp = new Date().toISOString();
    const method = req.method || 'UNKNOWN';
    const url = (req.originalUrl || req.path || '/').substring(0, 200);

    // Log internally with minimal info - no stack traces
    if (isProduction) {
        console.error(`[JVD Error ${timestamp}] ${method} ${url}: ${err.message || 'Unknown error'}`);
    } else {
        // In development, log more details for debugging
        console.error(`[JVD Error] ${timestamp} ${method} ${url}:`, err);
    }

    const statusCode = err.status || err.statusCode || 500;

    // Determine user message - never expose internal error codes or stack traces
    let userMessage;
    if (statusCode < 400) {
        userMessage = 'An unexpected condition occurred.';
    } else if (statusCode === 400) {
        userMessage = 'Invalid request - please check your input and try again.';
    } else if (statusCode === 401) {
        userMessage = 'Unauthorized - please log in again.';
    } else if (statusCode === 403) {
        userMessage = 'Forbidden - you do not have permission for this action.';
    } else if (statusCode === 404) {
        userMessage = 'The requested resource was not found.';
    } else if (statusCode === 429) {
        userMessage = 'Too many requests - please slow down and try again.';
    } else {
        userMessage = 'An unexpected server error occurred. Please try again later.';
    }

    // If API request, return JSON with generic message
    if ((req.originalUrl || req.path).startsWith('/api/') || (req.headers.accept && req.headers.accept.includes('application/json'))) {
        return res.status(statusCode).json({
            success: false,
            error: userMessage,
            code: statusCode < 500 ? `HTTP_${statusCode}` : 'SERVER_ERROR'
        });
    }

    // Otherwise show flash message and redirect (avoid redirect loops if session/dashboard fails)
    if (req.session && typeof req.flash === 'function') {
        req.flash('error', `⚠️ ${userMessage}`);
    }

    res.status(statusCode);
    const referer = req.headers.referer;
    if (referer && !referer.includes('/error')) {
        try {
            const refPath = new URL(referer).pathname;
            if (refPath !== req.path) {
                return res.redirect(referer);
            }
        } catch (_) {
            // Ignore malformed referer
        }
    }
    if (req.path === '/dashboard') {
        return res.type('text/plain').send(`Error ${statusCode}: ${userMessage}`);
    }
    res.redirect('/dashboard');
}

module.exports = {
    errorHandler
};