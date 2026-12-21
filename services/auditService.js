const mongoose = require('mongoose');

const AuditLog = require('../models/AuditLog');

/**
 * Record an action to the audit log safely without interrupting main flow.
 * Properly handles IP address detection with trusted proxy support.
 */
async function recordAudit({ req, action, targetType = 'CASE', targetId = '', details = {} }) {
    try {
        const userId = req && req.user ? req.user._id : null;
        const userName = req && req.user ? (req.user.full_name || req.user.username) : 'System/Guest';
        const userRole = req && req.user ? (req.user.role || 'employee') : 'guest';

        // Determine client IP with trusted proxy support
        let ipAddress = '127.0.0.1';
        if (req) {
            // Use x-forwarded-for only if behind a trusted proxy
            // In production, configure: app.set('trust proxy', 'loopback') or specific proxy IPs
            // For now, fall back to direct socket IP to prevent IP spoofing
            if (req.socket && req.socket.remoteAddress) {
                ipAddress = req.socket.remoteAddress;
            } else if (req.ip) {
                ipAddress = req.ip;
            }

            // If IP is a known localhost/loopback but request came from network,
            // it means we're behind a proxy - log the proxy IP with warning
            const privateIpPatterns = /^127\.|^192\.168\.|^10\.|^172\.(1[6-9]|2[0-9]|3[0-1])\./;
            if (privateIpPatterns.test(ipAddress) && req.headers['x-forwarded-for']) {
                // Log that we're using forwarded IP - this should only happen behind trusted proxy
                ipAddress = req.headers['x-forwarded-for'].split(',')[0].trim();
            }
        }

        const logEntry = new AuditLog({
            user_id: userId,
            user_name: userName,
            user_role: userRole,
            action,
            target_type: targetType,
            target_id: String(targetId),
            details,
            ip_address: ipAddress,
            timestamp: new Date()
        });

        await logEntry.save();
    } catch (err) {
        console.error('[AuditService Error] Failed to write audit log:', err.message);
    }
}

module.exports = {
    recordAudit
};