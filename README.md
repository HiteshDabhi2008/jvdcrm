# 🐾 Jivdaya Vatsalya Dham (JVD) CRM

> **Edufun Foundation Trust • Veterinary Hospital & Animal Rescue Management System**  
> Comprehensive clinical CRM for logging emergency rescues, tracking treatments, managing triage status, generating medical sheets, and maintaining immutable audit trails.

---

## 🌟 Key Features

- **🚨 24/7 Emergency Intake:** Log incoming emergency calls with caller information, village/GPS coordinates, animal classification (Domestic vs. Wild), and species.
- **🆔 Atomic Sequence Numbering:** Automatic generation of unique case registration numbers (`JVD-YYYY-0001`) with concurrency safety.
- **📊 Real-Time Clinical Dashboard:** Instant statistical breakdown of under treatment, site treated, admitted to JVD, released, and deceased animals.
- **📋 Records Lookup & Filter:** Search and filter cases by date range, animal type, species, or status; update medical notes and treatment plans.
- **🖨️ Printable Medical Sheets:** Formatted A4 clinical sheets ready for hospital doctors and shelter record keeping.
- **🛡️ Head Administration Portal:** Staff account approvals, role assignments (Head Administrator vs. Care Employee), status toggling, and Excel/PDF data exports.
- **🔒 Immutable Audit Logs:** Centralized tracking of status updates, logins, and case modifications.
- **👤 Modern Staff Profile:** Custom avatar display, password update, editable profile details, and realistic confirmation-protected sign-out.

---

## 🛠️ Tech Stack

- **Runtime & Framework:** [Node.js](https://nodejs.org/) (v18+) with [Express.js](https://expressjs.com/)
- **Database & ORM:** [MongoDB Atlas](https://www.mongodb.com/atlas) with [Mongoose](https://mongoosejs.com/)
- **Templating Engine:** [Nunjucks](https://mozilla.github.io/nunjucks/) (MVC architecture with Jinja2-compatible helpers)
- **Authentication:** [Passport.js](http://www.passportjs.org/) (Local Strategy + Google OAuth 2.0)
- **Security & Utilities:** Helmet, Express Rate Limit, BCrypt, Connect-Flash, Cookie-Parser, ExcelJS, PDFKit

---

## 📂 Project Structure

```
jvd_complete/
├── server.js              # Application entrypoint & server configuration
├── .env                   # Environment variables (private credentials)
├── package.json           # Dependencies and scripts
│
├── views/                 # HTML templates (rendered via Nunjucks)
│   ├── index.html         # Homepage & Hospital Overview
│   ├── login.html         # Staff Login Page
│   ├── register.html      # Staff Registration Page
│   ├── dashboard.html     # CRM Statistics & Recent Cases
│   ├── profile.html       # User Profile & Account Settings
│   ├── entry.html         # Case Intake Form
│   ├── view.html          # Case Database Search & Filter
│   ├── print_case.html    # Medical Case Sheet Print View
│   ├── success.html       # Case Submission Receipt
│   └── admin.html         # Head Admin Management Portal
│
├── static/                # Static assets
│   ├── style.css          # Design system & button styles
│   └── JVD_logo.jpeg      # Brand logo
│
├── models/                # MongoDB Mongoose Schemas
│   ├── User.js            # Staff accounts & roles
│   ├── Case.js            # Rescue records & medical triage
│   ├── Counter.js         # Sequential registration number counter
│   └── AuditLog.js        # Audit trail logs
│
├── routes/                # Application Routes
│   ├── webRoutes.js       # Page navigation endpoints
│   └── apiRoutes.js       # RESTful API endpoints
│
├── controllers/           # Business Logic
│   ├── authController.js       # Authentication & session handlers
│   ├── caseController.js       # Case creation, update, & lookup
│   ├── dashboardController.js  # Analytics & metrics aggregation
│   ├── adminController.js      # User management & audit reports
│   └── exportController.js     # Excel and PDF generators
│
├── middleware/            # Custom Middleware
│   ├── auth.js            # Route protection (isAuthenticated)
│   ├── rbac.js            # Role protection (requireHeadAdmin)
│   ├── security.js        # HTTP headers & sanitization
│   ├── rateLimiter.js     # Brute-force rate limiting
│   └── errorHandler.js    # Error handling & flash messages
│
├── services/              # Shared Services
│   ├── auditService.js        # Audit logger service
│   ├── contributionService.js # Donor contribution service
│   └── exportService.js       # Spreadsheet builder
│
└── config/
    └── mongodb.js         # MongoDB native driver helper
```

---

## 🚀 Getting Started

### 1. Prerequisites
- **Node.js** (v18.0.0 or higher)
- **npm** (v9.0.0 or higher)
- A **MongoDB** database (local instance or [MongoDB Atlas](https://www.mongodb.com/atlas))

### 2. Installation
Clone the repository and install dependencies:
```bash
git clone https://github.com/HiteshDabhi2008/jvdcrm.git
cd jvdcrm
npm install
```

### 3. Environment Variables
Create a `.env` file in the root directory:
```env
# Database Connection
MONGODB_URI=mongodb+srv://<username>:<password>@cluster.mongodb.net/jvd_crm?retryWrites=true&w=majority

# Server Port
PORT=5000

# Session Secret
SESSION_SECRET=your_super_secret_session_key

# Optional: Google OAuth 2.0 Credentials
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

# Allowed Domain for Staff Authentication
ALLOWED_DOMAIN=edufunfoundation.in
```

> **Note:** If using MongoDB Atlas, ensure your IP address is whitelisted under **Network Access** in your Atlas dashboard (`0.0.0.0/0` or your current public IP).

### 4. Running the Application
```bash
# Start the server
npm start
```

Open your browser and visit:
👉 **`http://127.0.0.1:5000`**

---

## 👥 Roles & Access Levels

| Role | Permissions |
|---|---|
| **Head Administrator** (`head`) | Full access: case intake, clinical triage, user approval/blocking, role assignment, audit logs, and Excel data exports. |
| **Care Employee** (`employee`) | Standard access: case intake, triage updates, medical record lookup, and personal profile management. |

> **Note:** The very first registered staff member automatically receives **Head Administrator** privileges.

---

## 📞 Hospital & Helpline Contact

- **📍 Hospital Location:** NH-168, Dhanera Khimat Highway, At: Samarvada Village, Ta: Dhanera, Dist: Banaskantha, Gujarat
- **🏢 Head Office:** 38, Navgrah Society, Behind Madhusudan Plaza, Dhanera, Gujarat (Pin: 385310)
- **📞 24/7 Helpline:** 97272-97187
- **📧 Email:** [info@edufunfoundation.in](mailto:info@edufunfoundation.in)
- **🌐 Website:** [edufunfoundation.in](https://edufunfoundation.in)

---

## 📄 License
ISC License • Jivdaya Vatsalya Dham (Edufun Foundation Trust)

