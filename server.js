const path = require('path');
require('dotenv').config({ quiet: true });
require('dotenv').config({ path: path.join(__dirname, '.env.local'), override: false, quiet: true });
const express = require('express');
const mongoose = require('mongoose');
const nunjucks = require('nunjucks');
const session = require('express-session');
const { MongoStore } = require('connect-mongo');
const passport = require('passport');
const flash = require('connect-flash');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');

const { securityHeaders, enforceSameOrigin, sanitizeRequestMiddleware } = require('./middleware/security');
const { errorHandler } = require('./middleware/errorHandler');
const { initPassport, getFirebaseClientConfig } = require('./controllers/authController');
const webRoutes = require('./routes/webRoutes');
const apiRoutes = require('./routes/apiRoutes');

const app = express();
const isProduction = process.env.NODE_ENV === 'production';

app.disable('x-powered-by');
const trustProxyEnv = (process.env.TRUST_PROXY || '').trim().toLowerCase();
if (trustProxyEnv === 'true' || trustProxyEnv === '1' || Boolean(process.env.VERCEL)) {
    app.set('trust proxy', 1);
}

// Validate session secret (never allow hardcoded weak defaults in production)
const rawSecret = (process.env.SESSION_SECRET || '').trim();
const isWeakSecret = !rawSecret || rawSecret.length < 32 || /your_|placeholder|dev_2026|changeme/i.test(rawSecret);
if (isProduction && isWeakSecret) {
    console.error('[JVD Security Error] SESSION_SECRET must be at least 32 characters and non-placeholder in production.');
    process.exit(1);
}
const sessionSecret = isWeakSecret ? crypto.randomBytes(48).toString('hex') : rawSecret;

// ── 1. Database Connection & Query Hardening ──
mongoose.set('sanitizeFilter', true);
mongoose.set('strictQuery', true);

let mongoUri = (process.env.MONGODB_URI || process.env.MONGODB_URI_MONGODB_URI || '').trim().replace(/^["']|["']$/g, '');
if (!mongoUri || mongoUri.includes('user:password@cluster.mongodb.net')) {
    if (isProduction) {
        console.error('[JVD Security Error] Valid MONGODB_URI (or MONGODB_URI_MONGODB_URI) environment variable is required in production.');
        process.exit(1);
    }
    console.log('⚠️ Placeholder or missing MongoDB URI detected. Falling back to local MongoDB.');
    mongoUri = 'mongodb://127.0.0.1:27017/jvd_crm';
}

mongoose.connection.on('connected', () => {
    console.log('[JVD] ✅ MongoDB Atlas Connected successfully to database: jvd_crm');
});

mongoose.connection.on('error', (err) => {
    console.error('[JVD] ❌ MongoDB Connection Error:', err.message);
});

mongoose.connection.on('disconnected', () => {
    console.warn('[JVD] ⚠️ MongoDB Disconnected. Retrying...');
});

const memoryFallbackStore = new session.MemoryStore();
let mongoSessionStore = null;
let cachedDbPromise = null;

function getActiveSessionStore() {
    if (!mongoSessionStore && mongoose.connection.readyState === 1) {
        mongoSessionStore = MongoStore.create({
            client: mongoose.connection.getClient(),
            dbName: 'jvd_crm',
            collectionName: 'sessions',
            ttl: 24 * 60 * 60,
            autoRemove: 'native'
        });
        mongoSessionStore.on('error', (err) => {
            console.error('[JVD] Session store error:', err.message);
        });
    }
    return mongoSessionStore || memoryFallbackStore;
}

/**
 * Reuse a single Mongoose connection across serverless invocations while
 * initializing the persistent MongoDB session store once connected.
 */
async function connectDB() {
    if (mongoose.connection.readyState === 1) {
        getActiveSessionStore();
        return mongoose.connection;
    }
    if (!cachedDbPromise) {
        cachedDbPromise = mongoose.connect(mongoUri, {
            dbName: 'jvd_crm',
            family: 4,
            serverSelectionTimeoutMS: 5000
        }).then((conn) => {
            getActiveSessionStore();
            return conn;
        }).catch(err => {
            cachedDbPromise = null;
            console.error('[JVD] Initial MongoDB Connection Error:', err.message);
            throw err;
        });
    }
    return cachedDbPromise;
}

connectDB().catch(() => {});

class ResilientSessionStore extends session.Store {
    _store() {
        return mongoose.connection.readyState === 1 ? getActiveSessionStore() : memoryFallbackStore;
    }
    get(sid, cb) {
        const primary = this._store();
        primary.get(sid, (err, sess) => {
            if (err && primary !== memoryFallbackStore) {
                return memoryFallbackStore.get(sid, cb);
            }
            cb(err, sess);
        });
    }
    set(sid, sess, cb) {
        const primary = this._store();
        primary.set(sid, sess, (err) => {
            if (err && primary !== memoryFallbackStore) {
                return memoryFallbackStore.set(sid, sess, cb);
            }
            if (cb) cb(err);
        });
    }
    destroy(sid, cb) {
        const primary = this._store();
        primary.destroy(sid, (err) => {
            if (err && primary !== memoryFallbackStore) {
                return memoryFallbackStore.destroy(sid, cb);
            }
            if (cb) cb(err);
        });
    }
    touch(sid, sess, cb) {
        const primary = this._store();
        if (typeof primary.touch === 'function') {
            primary.touch(sid, sess, (err) => {
                if (err && primary !== memoryFallbackStore && typeof memoryFallbackStore.touch === 'function') {
                    return memoryFallbackStore.touch(sid, sess, cb);
                }
                if (cb) cb(err);
            });
        } else if (cb) {
            cb();
        }
    }
}

// ── 2. Security Headers, Origin Enforcement & Parsers ──
app.use(securityHeaders);
app.use(enforceSameOrigin);
app.use(cookieParser(sessionSecret));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.json({ limit: '2mb' }));
app.use(sanitizeRequestMiddleware);

// ── 3. Static Files (Serve public/ + static/ before DB/session middleware) ──
app.use('/static', express.static(path.join(__dirname, 'public', 'static'), { dotfiles: 'deny', index: false }));
app.use('/static', express.static(path.join(__dirname, 'static'), { dotfiles: 'deny', index: false }));
app.use(express.static(path.join(__dirname, 'public'), { dotfiles: 'deny', index: false }));
app.use(express.static(path.join(__dirname, 'static'), { dotfiles: 'deny', index: false }));
app.get('/JVD_logo.jpeg', (req, res) => {
    res.sendFile(path.join(__dirname, 'static', 'JVD_logo.jpeg'));
});

// Ensure MongoDB connection is ready on cold serverless starts
app.use(async (req, res, next) => {
    try {
        await connectDB();
    } catch (_) {
        // Handled cleanly via mongoose.connection.readyState checks in controllers
    }
    next();
});

// ── 4. Session Configuration ──
app.use(session({
    name: 'jvd.sid',
    secret: sessionSecret,
    store: new ResilientSessionStore(),
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: process.env.COOKIE_SECURE === 'true' ? true : 'auto',
        sameSite: 'lax',
        maxAge: 24 * 60 * 60 * 1000 // 24 Hours
    }
}));

app.use(flash());

// ── 5. Passport Authentication ──
initPassport();
app.use(passport.initialize());
app.use(passport.session());

// ── 6. Nunjucks Template Engine Setup ──
app.set('views', path.join(__dirname, 'views'));
const env = nunjucks.configure(path.join(__dirname, 'views'), {
    autoescape: true,
    express: app,
    noCache: !isProduction
});

// Custom Nunjucks extension for Jinja2 {% with var = expr %} ... {% endwith %}
function WithExtension() {
    this.tags = ['with'];
    this.parse = function(parser, nodes, lexer) {
        const tok = parser.nextToken();
        const args = parser.parseSignature(null, true);
        parser.advanceAfterBlockEnd(tok.value);
        const body = parser.parseUntilBlocks('endwith');
        parser.advanceAfterBlockEnd();
        return new nodes.CallExtension(this, 'run', args, [body]);
    };
    this.run = function(context, ...args) {
        const body = args.pop();
        const kwargs = args[args.length - 1];
        const ctx = context.ctx;
        const oldValues = {};
        if (kwargs && typeof kwargs === 'object') {
            for (const [k, v] of Object.entries(kwargs)) {
                oldValues[k] = ctx[k];
                ctx[k] = v;
            }
        }
        const res = body();
        if (kwargs && typeof kwargs === 'object') {
            for (const k of Object.keys(kwargs)) {
                if (oldValues[k] !== undefined) {
                    ctx[k] = oldValues[k];
                } else {
                    delete ctx[k];
                }
            }
        }
        return new nunjucks.runtime.SafeString(res);
    };
}
env.addExtension('WithExtension', new WithExtension());

// Custom filters
env.addFilter('slice', function(val, start, end) {
    if (typeof val === 'string' || Array.isArray(val)) {
        return val.slice(start, end);
    }
    return val;
});
env.addFilter('tojson', function(obj) {
    return new nunjucks.runtime.SafeString(JSON.stringify(obj));
});

// Standard options
const { STATUS_OPTIONS, INITIAL_STATUS_OPTIONS, FINAL_STATUS_OPTIONS } = require('./models/Case');
env.addGlobal('status_options', STATUS_OPTIONS);
env.addGlobal('initial_status_options', INITIAL_STATUS_OPTIONS);
env.addGlobal('final_status_options', FINAL_STATUS_OPTIONS);

const SPECIES_MAP = {
    "Domestic": ["Dog","Cow","Buffalo","Puppy","Goat","Sheep","Horse",
                 "Donkey","Rabbit","Cat","Ox","Duck","Hen","Turkey",
                 "Parrot","Love Bird","Cockatiel","Budgerigar"],
    "Wild":     ["Nilgai","Monkey","Monitor Lizard","Snake","Fox","Jackal",
                 "Sparrow","Pigeon","Kabar (Myna)","Peacock","Eagle",
                 "Deer","Leopard","Wolf","Bear"]
};
env.addGlobal('species_map', SPECIES_MAP);

// Polyfill url_for for full template compatibility
const routesMap = {
    'home': '/',
    'login': '/login',
    'register': '/register',
    'dashboard': '/dashboard',
    'profile': '/profile',
    'admin': '/admin',
    'entry': '/entry',
    'view_records': '/view',
    'entry_save': '/entry/save',
    'entry_update': '/entry/update',
    'entry_lookup': '/entry/lookup',
    'api_cases': '/api/cases',
    'logout': '/logout',
    'google.login': '/auth/google'
};

const urlForPolyfill = function(name, kwargs) {
    if (name === 'static') {
        return '/static/' + (kwargs ? kwargs.filename : '');
    }
    if (name === 'print_case' && kwargs && kwargs.reg_no) {
        return '/print/' + kwargs.reg_no;
    }
    if (name === 'success' && kwargs && kwargs.reg_no) {
        return '/success/' + kwargs.reg_no;
    }
    return routesMap[name] || '#';
};
urlForPolyfill.__doc__ = { 'google.login': true };
env.addGlobal('url_for', urlForPolyfill);

app.set('view engine', 'html');

// Template locals & flash messaging
app.use((req, res, next) => {
    if (req.user) {
        res.locals.current_user = {
            _id: req.user._id,
            full_name: req.user.full_name,
            username: req.user.username,
            email: req.user.email,
            phone: req.user.phone,
            address: req.user.address,
            department: req.user.department,
            designation: req.user.designation,
            role: req.user.role,
            status: req.user.status,
            avatar: req.user.avatar,
            googleId: Boolean(req.user.googleId),
            last_login: req.user.last_login,
            has_password: Boolean(req.user.password)
        };
    } else {
        res.locals.current_user = null;
    }
    res.locals.allowed_domain = (process.env.ALLOWED_DOMAIN || 'edufunfoundation.in').trim().replace(/^["']|["']$/g, '');
    res.locals.firebase_config = getFirebaseClientConfig();
    
    res.locals.get_flashed_messages = function(options) {
        let messages = [];
        const errs = req.flash('error');
        const succ = req.flash('success');
        if (options && options.with_categories) {
            errs.forEach(m => messages.push(['error', m]));
            succ.forEach(m => messages.push(['success', m]));
        } else {
            messages = errs.concat(succ);
        }
        return messages;
    };
    next();
});

// ── 7. Mount Routes ──
app.use('/api', apiRoutes);
app.use('/', webRoutes);

// 404 Handler (return clean 404 without path leaks)
app.use((req, res) => {
    if ((req.originalUrl || req.path).startsWith('/api/') || (req.headers.accept && req.headers.accept.includes('application/json'))) {
        return res.status(404).json({ success: false, error: 'Resource not found', code: 'HTTP_404' });
    }
    res.status(404).type('text/plain').send('404 - Not Found');
});

// ── 8. Error Handling ──
app.use(errorHandler);

// ── 9. Server Initialization ──
const PORT = process.env.PORT || 5000;
if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`[JVD CRM] System online and ready at http://127.0.0.1:${PORT}`);
    });
}

module.exports = app;
