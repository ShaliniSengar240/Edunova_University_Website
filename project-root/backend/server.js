const express = require('express');
const mysql = require('mysql2');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const bodyParser = require('body-parser');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000; // ✅ Fixed: was conflicting with port 5000

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// Serve uploaded files
const UPLOADS_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}
app.use('/uploads', express.static(UPLOADS_DIR));

// MySQL Connection Pool
const db = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'edunova_university',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

// Test database connection
db.getConnection((err, connection) => {
    if (err) {
        console.error('❌ Error connecting to database:', err.message);
        console.error('👉 Make sure MySQL is running and the database "edunova_university" exists.');
        console.error('👉 Check your .env file for DB_HOST, DB_USER, DB_PASSWORD, DB_NAME.');
        return;
    }
    console.log('✅ Connected to MySQL database successfully!');
    connection.release();

    // Auto-migrate: add updated_by columns to applications
    const columnsToAdd = [
        { name: 'updated_by_admin_id',   def: 'INT NULL' },
        { name: 'updated_by_admin_name', def: 'VARCHAR(100) NULL' }
    ];

    // Security question columns on users table
    const sqColumns = [
        { name: 'sq1_answer', def: 'VARCHAR(255) NULL' },
        { name: 'sq2_answer', def: 'VARCHAR(255) NULL' },
        { name: 'sq3_answer', def: 'VARCHAR(255) NULL' },
        { name: 'sq4_answer', def: 'VARCHAR(255) NULL' },
        { name: 'sq5_answer', def: 'VARCHAR(255) NULL' }
    ];

    sqColumns.forEach(col => {
        db.query(
            `SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = ?`,
            [col.name],
            (err, rows) => {
                if (err) { console.warn('SQ migration check error:', err.message); return; }
                if (rows[0].cnt === 0) {
                    db.query(`ALTER TABLE users ADD COLUMN ${col.name} ${col.def}`, (err2) => {
                        if (err2) console.warn('SQ migration error:', err2.message);
                        else console.log('✓ Migration: added column ' + col.name);
                    });
                }
            }
        );
    });

    columnsToAdd.forEach(col => {
        db.query(
            `SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE()
               AND TABLE_NAME   = 'applications'
               AND COLUMN_NAME  = ?`,
            [col.name],
            (err, rows) => {
                if (err) { console.warn('Migration check error:', err.message); return; }
                if (rows[0].cnt === 0) {
                    db.query(
                        `ALTER TABLE applications ADD COLUMN ${col.name} ${col.def}`,
                        (err2) => {
                            if (err2) console.warn('Migration error:', err2.message);
                            else console.log('✓ Migration: added column ' + col.name);
                        }
                    );
                }
            }
        );
    });
});

// JWT Secret Key
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-this-in-production';

// ==================== AUTH MIDDLEWARE ====================

// Verify JWT token — sets req.userId, req.userRole, req.userTable
const verifyToken = (req, res, next) => {
    const token = req.headers['authorization'];

    if (!token) {
        return res.status(403).json({ message: 'No token provided' });
    }

    jwt.verify(token.replace('Bearer ', ''), JWT_SECRET, (err, decoded) => {
        if (err) {
            return res.status(401).json({ message: 'Unauthorized' });
        }
        req.userId    = decoded.id;
        req.userRole  = decoded.role;   // 'student' | 'admin'
        req.userTable = decoded.role === 'admin' ? 'admins' : 'users';
        next();
    });
};

// Restrict a route to admins only
const requireAdmin = (req, res, next) => {
    if (req.userRole !== 'admin') {
        return res.status(403).json({ message: 'Access denied. Admin only.' });
    }
    next();
};

// ==================== FILE UPLOAD SETUP ====================

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, UPLOADS_DIR);
    },
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase() || '';
        const safeExt = ['.pdf', '.jpg', '.jpeg', '.png'].includes(ext) ? ext : '';
        const rand = Math.random().toString(36).slice(2, 8);
        cb(null, `doc_${req.userId}_${Date.now()}_${rand}${safeExt}`);
    }
});

function fileFilter(req, file, cb) {
    const allowed = ['application/pdf', 'image/jpeg', 'image/png'];
    if (!allowed.includes(file.mimetype)) {
        return cb(new Error('Only PDF, JPG/JPEG, and PNG files are allowed'));
    }
    cb(null, true);
}

const upload = multer({
    storage,
    fileFilter,
    limits: { fileSize: 5 * 1024 * 1024 } // 5MB
});

// ==================== ROUTES ====================

app.get('/', (req, res) => {
    res.json({ message: 'EduNova University API Server is running!' });
});

// ==================== AUTHENTICATION ROUTES ====================

// Register new STUDENT
app.post('/api/auth/register', async (req, res) => {
    try {
        const { name, email, password, phone, sq_answers } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({ message: 'Please provide all required fields' });
        }
        if (!sq_answers || sq_answers.length !== 5 || sq_answers.some(a => !a || !a.trim())) {
            return res.status(400).json({ message: 'Please answer all 5 security questions' });
        }

        // Check for duplicate email in BOTH tables
        db.query('SELECT id FROM users WHERE email = ?', [email], (err, studentRows) => {
            if (err) return res.status(500).json({ message: 'Database error', error: err.message });

            if (studentRows.length > 0) {
                return res.status(400).json({ message: 'User already exists with this email' });
            }

            db.query('SELECT id FROM admins WHERE email = ?', [email], async (err, adminRows) => {
                if (err) return res.status(500).json({ message: 'Database error', error: err.message });

                if (adminRows.length > 0) {
                    return res.status(400).json({ message: 'User already exists with this email' });
                }

                const hashedPassword = await bcrypt.hash(password, 10);
                const studentId = 'STU' + Date.now().toString().slice(-8);

                const query = `INSERT INTO users
                    (name, email, password, phone, student_id,
                     sq1_answer, sq2_answer, sq3_answer, sq4_answer, sq5_answer)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

                db.query(query, [
                    name, email, hashedPassword, phone || null, studentId,
                    sq_answers[0].trim(), sq_answers[1].trim(),
                    sq_answers[2].trim(), sq_answers[3].trim(), sq_answers[4].trim()
                ], (err, result) => {
                    if (err) return res.status(500).json({ message: 'Error creating user', error: err.message });

                    res.status(201).json({
                        message: 'User registered successfully',
                        studentId: studentId
                    });
                });
            });
        });
    } catch (error) {
        res.status(500).json({ message: 'Server error', error: error.message });
    }
});

// Login — checks users table first, then admins table
app.post('/api/auth/login', (req, res) => {
    try {
        const { email, password, role } = req.body;

        if (!email || !password) {
            return res.status(400).json({ message: 'Please provide email and password' });
        }

        // Helper that checks one table and calls back with results
        const checkTable = (table, cb) => {
            db.query(`SELECT * FROM ${table} WHERE email = ?`, [email], cb);
        };

        // Try students first, then admins
        checkTable('users', async (err, studentRows) => {
            if (err) return res.status(500).json({ message: 'Database error', error: err.message });

            checkTable('admins', async (err, adminRows) => {
                if (err) return res.status(500).json({ message: 'Database error', error: err.message });

                let user = null;
                let detectedRole = null;

                if (role === 'admin') {
                    user = adminRows[0] || null;
                    detectedRole = 'admin';
                } else if (role === 'student') {
                    user = studentRows[0] || null;
                    detectedRole = 'student';
                } else {
                    // No role specified — pick whichever table has the email
                    if (studentRows.length > 0) { user = studentRows[0]; detectedRole = 'student'; }
                    else if (adminRows.length > 0) { user = adminRows[0]; detectedRole = 'admin'; }
                }

                if (!user) {
                    return res.status(401).json({ message: 'Invalid credentials' });
                }

                const isPasswordValid = await bcrypt.compare(password, user.password);
                if (!isPasswordValid) {
                    return res.status(401).json({ message: 'Invalid credentials' });
                }

                const token = jwt.sign(
                    { id: user.id, email: user.email, role: detectedRole },
                    JWT_SECRET,
                    { expiresIn: '24h' }
                );

                res.json({
                    message: 'Login successful',
                    token: token,
                    user: {
                        id: user.id,
                        name: user.name,
                        email: user.email,
                        role: detectedRole,
                        student_id: user.student_id || null
                    }
                });
            });
        });
    } catch (error) {
        res.status(500).json({ message: 'Server error', error: error.message });
    }
});

// ==================== FORGOT PASSWORD (SECURITY QUESTIONS) ====================

// Check if email is registered (Step 1)
app.post('/api/auth/check-email', (req, res) => {
    const { email } = req.body;
    if (!email) return res.status(400).json({ message: 'Email is required' });

    db.query('SELECT id, sq1_answer FROM users WHERE email = ?', [email.trim().toLowerCase()], (err, rows) => {
        if (err) return res.status(500).json({ message: 'Database error', error: err.message });
        if (rows.length === 0) return res.status(404).json({ message: 'No account found with this email address.' });
        if (!rows[0].sq1_answer) return res.status(400).json({ message: 'Security questions were not set for this account. Please contact support.' });
        res.json({ message: 'Email found' });
    });
});

// The 5 fixed security questions
const SECURITY_QUESTIONS = [
    'What is your place of birth?',
    'What is your mother tongue?',
    "What was your childhood nickname?",
    'What was your favorite subject in school?',
    'What was the name of your primary school?'
];

app.get('/api/auth/security-questions', (req, res) => {
    res.json({ questions: SECURITY_QUESTIONS });
});

// Verify answers and reset password
app.post('/api/auth/forgot-password', async (req, res) => {
    try {
        const { email, answers } = req.body;

        if (!email || !answers || answers.length !== 5) {
            return res.status(400).json({ message: 'Email and all 5 answers are required' });
        }

        db.query('SELECT * FROM users WHERE email = ?', [email.trim().toLowerCase()], async (err, rows) => {
            if (err) return res.status(500).json({ message: 'Database error', error: err.message });

            if (rows.length === 0) {
                return res.status(404).json({ message: 'No account found with this email address.' });
            }

            const user = rows[0];

            if (!user.sq1_answer) {
                return res.status(400).json({
                    message: 'Security questions were not set for this account. Please contact support.'
                });
            }

            const stored = [user.sq1_answer, user.sq2_answer, user.sq3_answer, user.sq4_answer, user.sq5_answer];
            const allMatch = answers.every((ans, i) =>
                ans.trim().toLowerCase() === (stored[i] || '').toLowerCase()
            );

            if (!allMatch) {
                return res.status(401).json({ message: 'One or more answers are incorrect. Please try again.' });
            }

            const tempPassword = 'Temp@' + Math.floor(100000 + Math.random() * 900000);
            const hashed = await bcrypt.hash(tempPassword, 10);

            db.query('UPDATE users SET password = ? WHERE id = ?', [hashed, user.id], (err) => {
                if (err) return res.status(500).json({ message: 'Error resetting password', error: err.message });
                res.json({
                    message: 'Password reset successful.',
                    tempPassword,
                    name: user.name
                });
            });
        });
    } catch (error) {
        res.status(500).json({ message: 'Server error', error: error.message });
    }
});

// ==================== USER PROFILE ROUTES ====================

// Get profile
app.get('/api/user/profile', verifyToken, (req, res) => {
    const columns = req.userRole === 'admin'
        ? 'id, name, email, phone, created_at'
        : 'id, name, email, phone, student_id, created_at';

    db.query(
        `SELECT ${columns} FROM ${req.userTable} WHERE id = ?`,
        [req.userId],
        (err, results) => {
            if (err) return res.status(500).json({ message: 'Database error', error: err.message });
            if (results.length === 0) return res.status(404).json({ message: 'User not found' });
            res.json({ user: { ...results[0], role: req.userRole } });
        }
    );
});

// Change password (students only)
app.put('/api/user/change-password', verifyToken, async (req, res) => {
    try {
        if (req.userRole !== 'student') {
            return res.status(403).json({ message: 'Only students can use this endpoint. Admins use /api/admin/change-password.' });
        }

        const { currentPassword, newPassword } = req.body;

        if (!currentPassword || !newPassword) {
            return res.status(400).json({ message: 'Current and new passwords are required' });
        }
        if (newPassword.length < 6) {
            return res.status(400).json({ message: 'New password must be at least 6 characters long' });
        }

        db.query('SELECT id, password FROM users WHERE id = ?', [req.userId], async (err, rows) => {
            if (err) return res.status(500).json({ message: 'Database error', error: err.message });
            if (rows.length === 0) return res.status(404).json({ message: 'User not found' });

            const user = rows[0];
            const isCurrentValid = await bcrypt.compare(currentPassword, user.password);
            if (!isCurrentValid) {
                return res.status(401).json({ message: 'Current password is incorrect' });
            }

            const hashedNew = await bcrypt.hash(newPassword, 10);
            db.query('UPDATE users SET password = ? WHERE id = ?', [hashedNew, user.id], (err) => {
                if (err) return res.status(500).json({ message: 'Error updating password', error: err.message });
                res.json({ message: 'Password updated successfully' });
            });
        });
    } catch (error) {
        res.status(500).json({ message: 'Server error', error: error.message });
    }
});

// Update profile
app.put('/api/user/profile', verifyToken, (req, res) => {
    const { name, phone } = req.body;

    db.query(
        `UPDATE ${req.userTable} SET name = ?, phone = ? WHERE id = ?`,
        [name, phone, req.userId],
        (err) => {
            if (err) return res.status(500).json({ message: 'Error updating profile', error: err.message });
            res.json({ message: 'Profile updated successfully' });
        }
    );
});

// ==================== COURSE ROUTES ====================

// Get all courses (public)
app.get('/api/courses', (req, res) => {
    db.query('SELECT * FROM courses ORDER BY created_at DESC', (err, results) => {
        if (err) return res.status(500).json({ message: 'Database error', error: err.message });
        res.json({ courses: results });
    });
});

// Get course by ID (public)
app.get('/api/courses/:id', (req, res) => {
    db.query('SELECT * FROM courses WHERE id = ?', [req.params.id], (err, results) => {
        if (err) return res.status(500).json({ message: 'Database error', error: err.message });
        if (results.length === 0) return res.status(404).json({ message: 'Course not found' });
        res.json({ course: results[0] });
    });
});

// Add new course (Admin only)
app.post('/api/courses', verifyToken, requireAdmin, (req, res) => {
    const { name, type, duration, description, fee } = req.body;

    db.query(
        'INSERT INTO courses (name, type, duration, description, fee) VALUES (?, ?, ?, ?, ?)',
        [name, type, duration, description, fee],
        (err, result) => {
            if (err) return res.status(500).json({ message: 'Error adding course', error: err.message });
            res.status(201).json({ message: 'Course added successfully', courseId: result.insertId });
        }
    );
});

// Update course by ID (Admin only)
app.put('/api/courses/:id', verifyToken, requireAdmin, (req, res) => {
    const { name, type, duration, description, fee } = req.body;
    db.query(
        'UPDATE courses SET name = ?, type = ?, duration = ?, description = ?, fee = ? WHERE id = ?',
        [name, type, duration, description, fee, req.params.id],
        (err, result) => {
            if (err) return res.status(500).json({ message: 'Error updating course', error: err.message });
            if (result.affectedRows === 0) return res.status(404).json({ message: 'Course not found' });
            res.json({ message: 'Course updated successfully' });
        }
    );
});

// Delete course by ID (Admin only)
app.delete('/api/courses/:id', verifyToken, requireAdmin, (req, res) => {
    db.query('DELETE FROM courses WHERE id = ?', [req.params.id], (err, result) => {
        if (err) return res.status(500).json({ message: 'Error deleting course', error: err.message });
        if (result.affectedRows === 0) return res.status(404).json({ message: 'Course not found' });
        res.json({ message: 'Course deleted successfully' });
    });
});

// ==================== STUDENT MANAGEMENT (Admin) ====================

// Get all students with their applications (Admin only)
app.get('/api/admin/students', verifyToken, requireAdmin, (req, res) => {
    const query = `
        SELECT 
            u.id, u.name, u.email, u.phone, u.student_id, u.created_at,
            a.application_id, a.status AS app_status,
            a.created_at AS applied_on,
            c.name AS course_name, c.type AS course_type
        FROM users u
        LEFT JOIN applications a ON a.user_id = u.id
        LEFT JOIN courses c ON c.id = a.course_id
        ORDER BY u.created_at DESC, a.created_at DESC
    `;
    db.query(query, (err, results) => {
        if (err) return res.status(500).json({ message: 'Database error', error: err.message });

        const studentMap = new Map();
        results.forEach(row => {
            if (!studentMap.has(row.id)) {
                studentMap.set(row.id, {
                    id: row.id,
                    name: row.name,
                    email: row.email,
                    phone: row.phone,
                    student_id: row.student_id,
                    created_at: row.created_at,
                    applications: []
                });
            }
            if (row.application_id) {
                studentMap.get(row.id).applications.push({
                    application_id: row.application_id,
                    status: row.app_status,
                    applied_on: row.applied_on,
                    course_name: row.course_name,
                    course_type: row.course_type
                });
            }
        });

        res.json({ students: Array.from(studentMap.values()) });
    });
});

// ==================== APPLICATION ROUTES ====================

// Submit course application (students only)
app.post('/api/applications', verifyToken, (req, res) => {
    const { course_id, additional_info } = req.body;

    if (!course_id) {
        return res.status(400).json({ message: 'Course ID is required' });
    }

    const applicationId = 'APP' + Date.now().toString().slice(-8);

    db.query(
        'INSERT INTO applications (user_id, course_id, application_id, additional_info, status) VALUES (?, ?, ?, ?, ?)',
        [req.userId, course_id, applicationId, additional_info || null, 'pending'],
        (err) => {
            if (err) return res.status(500).json({ message: 'Error submitting application', error: err.message });
            res.status(201).json({ message: 'Application submitted successfully', applicationId });
        }
    );
});

// Get current student's own applications
app.get('/api/applications/my-applications', verifyToken, (req, res) => {
    const query = `
        SELECT a.*, c.name AS course_name, c.type AS course_type, c.duration, c.fee
        FROM applications a
        JOIN courses c ON a.course_id = c.id
        WHERE a.user_id = ?
        ORDER BY a.created_at DESC
    `;

    db.query(query, [req.userId], (err, results) => {
        if (err) return res.status(500).json({ message: 'Database error', error: err.message });
        res.json({ applications: results });
    });
});

// Get ALL applications (Admin only)
app.get('/api/applications', verifyToken, requireAdmin, (req, res) => {
    const query = `
        SELECT 
            a.*,
            u.name       AS student_name,
            u.email      AS student_email,
            u.student_id AS student_id,
            u.phone      AS student_phone,
            u.created_at AS student_created_at,
            c.name       AS course_name,
            c.type       AS course_type
        FROM applications a
        JOIN users u ON a.user_id = u.id
        JOIN courses c ON a.course_id = c.id
        ORDER BY a.created_at DESC
    `;

    db.query(query, (err, results) => {
        if (err) return res.status(500).json({ message: 'Database error', error: err.message });
        res.json({ applications: results });
    });
});

// Update application status (Admin only)
app.put('/api/applications/:id/status', verifyToken, requireAdmin, (req, res) => {
    const { status } = req.body;

    if (!['pending', 'approved', 'rejected', 'review'].includes(status)) {
        return res.status(400).json({ message: 'Invalid status' });
    }

    db.query('SELECT name FROM admins WHERE id = ?', [req.userId], (err, adminRows) => {
        if (err) return res.status(500).json({ message: 'Database error', error: err.message });
        const adminName = adminRows.length > 0 ? adminRows[0].name : 'Admin';

        db.query(
            'UPDATE applications SET status = ?, updated_by_admin_id = ?, updated_by_admin_name = ? WHERE id = ?',
            [status, req.userId, adminName, req.params.id],
            (err) => {
                if (err) {
                    // Fallback if updated_by columns don't exist yet
                    db.query(
                        'UPDATE applications SET status = ? WHERE id = ?',
                        [status, req.params.id],
                        (err2) => {
                            if (err2) return res.status(500).json({ message: 'Error updating status', error: err2.message });
                            res.json({ message: 'Application status updated successfully' });
                        }
                    );
                    return;
                }
                res.json({ message: 'Application status updated successfully' });
            }
        );
    });
});

// Delete/Cancel application (Student — their own pending applications only)
app.delete('/api/applications/:applicationId', verifyToken, (req, res) => {
    const { applicationId } = req.params;

    if (req.userRole !== 'student') {
        return res.status(403).json({ success: false, message: 'Only students can cancel their applications' });
    }

    db.query('SELECT * FROM applications WHERE application_id = ?', [applicationId], (err, results) => {
        if (err) return res.status(500).json({ success: false, message: 'Database error', error: err.message });
        if (results.length === 0) return res.status(404).json({ success: false, message: 'Application not found' });

        const application = results[0];

        if (application.user_id !== req.userId) {
            return res.status(403).json({ success: false, message: 'You can only cancel your own applications' });
        }

        if (application.status !== 'pending') {
            return res.status(400).json({
                success: false,
                message: `Cannot cancel ${application.status} applications. Only pending applications can be cancelled.`
            });
        }

        db.query('DELETE FROM applications WHERE application_id = ?', [applicationId], (err) => {
            if (err) return res.status(500).json({ success: false, message: 'Error cancelling application', error: err.message });
            res.json({ success: true, message: 'Application cancelled successfully', application_id: applicationId });
        });
    });
});

// ==================== DOCUMENT UPLOAD ROUTES ====================

app.post('/api/uploads/document', verifyToken, upload.single('file'), (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ message: 'No file uploaded' });

        const docType = String(req.body.docType || '').trim();
        const urlPath = `/uploads/${req.file.filename}`;

        res.status(201).json({
            message: 'Uploaded successfully',
            docType,
            originalName: req.file.originalname,
            mimeType: req.file.mimetype,
            size: req.file.size,
            url: `${req.protocol}://${req.get('host')}${urlPath}`,
            path: urlPath
        });
    } catch (error) {
        res.status(500).json({ message: 'Upload failed', error: error.message });
    }
});

// ==================== CONTACT ROUTES ====================

app.post('/api/contact', (req, res) => {
    const { name, email, phone, subject, message } = req.body;

    if (!name || !email || !subject || !message) {
        return res.status(400).json({ message: 'Please provide all required fields' });
    }

    db.query(
        'INSERT INTO contact_messages (name, email, phone, subject, message) VALUES (?, ?, ?, ?, ?)',
        [name, email, phone || null, subject, message],
        (err) => {
            if (err) return res.status(500).json({ message: 'Error submitting message', error: err.message });
            res.status(201).json({ message: 'Message sent successfully' });
        }
    );
});

// Get all contact messages (Admin only)
app.get('/api/contact', verifyToken, requireAdmin, (req, res) => {
    db.query('SELECT * FROM contact_messages ORDER BY created_at DESC', (err, results) => {
        if (err) return res.status(500).json({ message: 'Database error', error: err.message });
        res.json({ messages: results });
    });
});

// ==================== ADMIN MANAGEMENT & STATS ====================

function generateAdminTempPassword() {
    const randomPart = Math.floor(100000 + Math.random() * 900000);
    return `Admin@${randomPart}`;
}

// Create a new admin account (existing admin only)
app.post('/api/admin/create', verifyToken, requireAdmin, async (req, res) => {
    try {
        const { name, email, phone } = req.body;

        if (!name || !email) {
            return res.status(400).json({ message: 'Name and email are required' });
        }

        db.query('SELECT id FROM admins WHERE email = ?', [email], (err, adminRows) => {
            if (err) return res.status(500).json({ message: 'Database error', error: err.message });
            if (adminRows.length > 0) {
                return res.status(400).json({ message: 'An admin already exists with this email' });
            }

            db.query('SELECT id FROM users WHERE email = ?', [email], async (err, userRows) => {
                if (err) return res.status(500).json({ message: 'Database error', error: err.message });
                if (userRows.length > 0) {
                    return res.status(400).json({ message: 'A student already exists with this email' });
                }

                const tempPassword = generateAdminTempPassword();
                const hashedPassword = await bcrypt.hash(tempPassword, 10);

                db.query(
                    'INSERT INTO admins (name, email, password, phone) VALUES (?, ?, ?, ?)',
                    [name, email, hashedPassword, phone || null],
                    (err, result) => {
                        if (err) return res.status(500).json({ message: 'Error creating admin', error: err.message });

                        res.status(201).json({
                            message: 'Admin created successfully',
                            admin: { id: result.insertId, name, email, phone: phone || null },
                            tempPassword
                        });
                    }
                );
            });
        });
    } catch (error) {
        res.status(500).json({ message: 'Server error', error: error.message });
    }
});

// List all admins (passwords never returned)
app.get('/api/admin/list', verifyToken, requireAdmin, (req, res) => {
    db.query('SELECT id, name, email, phone, created_at FROM admins ORDER BY created_at DESC', (err, results) => {
        if (err) return res.status(500).json({ message: 'Database error', error: err.message });
        res.json({ admins: results });
    });
});

// Delete an admin (cannot delete the last remaining admin)
app.delete('/api/admin/:id', verifyToken, requireAdmin, (req, res) => {
    const adminId = parseInt(req.params.id, 10);
    if (Number.isNaN(adminId)) {
        return res.status(400).json({ message: 'Invalid admin ID' });
    }

    db.query('SELECT COUNT(*) AS count FROM admins', (err, countRows) => {
        if (err) return res.status(500).json({ message: 'Database error', error: err.message });

        const totalAdmins = countRows[0]?.count || 0;
        if (totalAdmins <= 1) {
            return res.status(400).json({ message: 'Cannot delete the last remaining admin' });
        }

        db.query('SELECT id FROM admins WHERE id = ?', [adminId], (err, rows) => {
            if (err) return res.status(500).json({ message: 'Database error', error: err.message });
            if (rows.length === 0) return res.status(404).json({ message: 'Admin not found' });

            db.query('DELETE FROM admins WHERE id = ?', [adminId], (err) => {
                if (err) return res.status(500).json({ message: 'Error deleting admin', error: err.message });
                res.json({ message: 'Admin deleted successfully' });
            });
        });
    });
});

// Change currently logged-in admin's own password
app.put('/api/admin/change-password', verifyToken, requireAdmin, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body;

        if (!currentPassword || !newPassword) {
            return res.status(400).json({ message: 'Current and new passwords are required' });
        }
        if (newPassword.length < 6) {
            return res.status(400).json({ message: 'New password must be at least 6 characters long' });
        }

        db.query('SELECT id, password FROM admins WHERE id = ?', [req.userId], async (err, rows) => {
            if (err) return res.status(500).json({ message: 'Database error', error: err.message });
            if (rows.length === 0) return res.status(404).json({ message: 'Admin not found' });

            const admin = rows[0];
            const isCurrentValid = await bcrypt.compare(currentPassword, admin.password);
            if (!isCurrentValid) {
                return res.status(401).json({ message: 'Current password is incorrect' });
            }

            const hashedNew = await bcrypt.hash(newPassword, 10);
            db.query('UPDATE admins SET password = ? WHERE id = ?', [hashedNew, admin.id], (err) => {
                if (err) return res.status(500).json({ message: 'Error updating password', error: err.message });
                res.json({ message: 'Password updated successfully' });
            });
        });
    } catch (error) {
        res.status(500).json({ message: 'Server error', error: error.message });
    }
});

// Admin dashboard stats
app.get('/api/admin/stats', verifyToken, requireAdmin, (req, res) => {
    const stats = {};

    db.query('SELECT COUNT(*) AS count FROM users', (err, results) => {
        if (err) return res.status(500).json({ message: 'Database error', error: err.message });
        stats.totalStudents = results[0].count;

        db.query('SELECT COUNT(*) AS count FROM courses', (err, results) => {
            if (err) return res.status(500).json({ message: 'Database error', error: err.message });
            stats.totalCourses = results[0].count;

            db.query('SELECT COUNT(*) AS count FROM applications', (err, results) => {
                if (err) return res.status(500).json({ message: 'Database error', error: err.message });
                stats.totalApplications = results[0].count;

                db.query('SELECT COUNT(*) AS count FROM applications WHERE status = "pending"', (err, results) => {
                    if (err) return res.status(500).json({ message: 'Database error', error: err.message });
                    stats.pendingApplications = results[0].count;

                    res.json({ stats });
                });
            });
        });
    });
});

// ==================== ERROR HANDLING ====================

app.use((req, res) => {
    res.status(404).json({ message: 'Route not found' });
});

app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({ message: 'Something went wrong!', error: err.message });
});

// ==================== START SERVER ====================

app.listen(PORT, () => {
    console.log(`✅ Server is running on port ${PORT}`);
    console.log(`🌐 API URL: http://localhost:${PORT}`);
});