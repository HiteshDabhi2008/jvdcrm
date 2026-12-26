const crypto = require('crypto');

const FIREBASE_CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let certCache = {
    certs: null,
    expiresAt: 0
};

function decodeBase64UrlJson(segment) {
    if (typeof segment !== 'string' || !segment) {
        throw new Error('Malformed JWT segment');
    }
    const jsonStr = Buffer.from(segment, 'base64url').toString('utf8');
    return JSON.parse(jsonStr);
}

function parseMaxAgeSeconds(cacheControlHeader) {
    if (!cacheControlHeader || typeof cacheControlHeader !== 'string') return 3600;
    const match = cacheControlHeader.match(/max-age=(\d+)/i);
    if (!match) return 3600;
    const val = parseInt(match[1], 10);
    return Number.isFinite(val) && val > 0 ? val : 3600;
}

/**
 * Fetch and cache Google's public X.509 signing certificates for Firebase Auth tokens.
 */
async function getFirebasePublicCerts(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && certCache.certs && now < certCache.expiresAt) {
        return certCache.certs;
    }

    const res = await fetch(FIREBASE_CERTS_URL, {
        method: 'GET',
        headers: { 'Accept': 'application/json' }
    });
    if (!res.ok) {
        throw new Error(`Failed to retrieve Firebase public certificates (HTTP ${res.status})`);
    }

    const certs = await res.json();
    if (!certs || typeof certs !== 'object') {
        throw new Error('Invalid Firebase certificate response');
    }

    const maxAgeSec = parseMaxAgeSeconds(res.headers.get('cache-control'));
    certCache = {
        certs,
        expiresAt: now + maxAgeSec * 1000
    };
    return certs;
}

/**
 * Cryptographically verify a Firebase ID Token (RS256) against Google's X.509 certificates
 * and validate all Firebase-required claims plus verified email checks.
 */
async function verifyFirebaseIdToken(idToken, expectedProjectId, options = {}) {
    if (typeof idToken !== 'string' || !idToken.trim()) {
        throw new Error('Missing Firebase ID token.');
    }
    if (!expectedProjectId || typeof expectedProjectId !== 'string') {
        throw new Error('Firebase project ID is not configured on the server.');
    }

    const parts = idToken.trim().split('.');
    if (parts.length !== 3) {
        throw new Error('Invalid Firebase ID token format.');
    }

    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    let header;
    let payload;
    try {
        header = decodeBase64UrlJson(encodedHeader);
        payload = decodeBase64UrlJson(encodedPayload);
    } catch {
        throw new Error('Invalid Firebase ID token encoding.');
    }

    if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
        throw new Error('Unsupported or unsigned Firebase token header.');
    }

    const fetchCerts = options.getCerts || getFirebasePublicCerts;
    let certs = await fetchCerts(false);
    let certPem = certs[header.kid];
    if (!certPem && !options.getCerts) {
        // Key may have just rotated; refresh once cleanly
        certs = await fetchCerts(true);
        certPem = certs[header.kid];
    }
    if (!certPem) {
        throw new Error('Unknown Firebase signing key ID.');
    }

    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const signature = Buffer.from(encodedSignature, 'base64url');
    const isValidSig = crypto.verify('RSA-SHA256', Buffer.from(signingInput, 'utf8'), certPem, signature);
    if (!isValidSig) {
        throw new Error('Invalid Firebase token signature.');
    }

    const nowSec = typeof options.nowSeconds === 'number' ? options.nowSeconds : Math.floor(Date.now() / 1000);
    const clockSkewSec = 300;
    const projectId = expectedProjectId.trim();
    const expectedIssuer = `https://securetoken.google.com/${projectId}`;

    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
        throw new Error('Firebase sign-in token has expired. Please sign in again.');
    }
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + clockSkewSec) {
        throw new Error('Firebase token issued-at timestamp is invalid.');
    }
    if (typeof payload.auth_time !== 'number' || payload.auth_time > nowSec + clockSkewSec) {
        throw new Error('Firebase token auth_time claim is invalid.');
    }
    if (payload.aud !== projectId) {
        throw new Error('Firebase token audience mismatch.');
    }
    if (payload.iss !== expectedIssuer) {
        throw new Error('Firebase token issuer mismatch.');
    }
    if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
        throw new Error('Firebase token subject (uid) is invalid.');
    }

    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    if (!email || payload.email_verified !== true) {
        throw new Error('A verified Google email address is required.');
    }

    return {
        uid: payload.sub.trim(),
        email,
        name: typeof payload.name === 'string' ? payload.name.trim() : '',
        picture: typeof payload.picture === 'string' ? payload.picture.trim() : '',
        signInProvider: payload.firebase && typeof payload.firebase.sign_in_provider === 'string'
            ? payload.firebase.sign_in_provider
            : 'firebase'
    };
}

module.exports = {
    verifyFirebaseIdToken,
    getFirebasePublicCerts
};
