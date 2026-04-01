const mysql = require('mysql2');
require('dotenv').config();

const connection = mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'edunova_university',
});

connection.connect((err) => {
    if (err) {
        console.error('Error connecting to MySQL:', err);
        process.exit(1);
    }

    console.log('Connected to MySQL');

    // Create admins table
    const createAdminsTable = `
        CREATE TABLE IF NOT EXISTS admins (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            email VARCHAR(100) UNIQUE NOT NULL,
            password VARCHAR(255) NOT NULL,
            phone VARCHAR(20),
            role ENUM('admin') DEFAULT 'admin',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_email (email)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `;

    connection.query(createAdminsTable, (err) => {
        if (err) {
            console.error('Error creating admins table:', err);
            connection.end();
            return;
        }

        console.log('Admins table created');

        // Move admin user from users to admins
        connection.query(
            'SELECT * FROM users WHERE email = ?',
            ['admin@edunova.edu'],
            (err, rows) => {
                if (err) {
                    console.error('Error selecting admin:', err);
                    connection.end();
                    return;
                }

                if (rows.length > 0) {
                    const admin = rows[0];
                    connection.query(
                        'INSERT INTO admins (name, email, password, phone, role) VALUES (?, ?, ?, ?, ?)',
                        [admin.name, admin.email, admin.password, admin.phone, 'admin'],
                        (err) => {
                            if (err) {
                                console.error('Error inserting admin into admins table:', err);
                            } else {
                                console.log('Admin moved to admins table');
                                // Delete from users table
                                connection.query('DELETE FROM users WHERE email = ?', ['admin@edunova.edu'], (err) => {
                                    if (err) console.error('Error deleting admin from users:', err);
                                    else console.log('Admin removed from users table');
                                    connection.end();
                                });
                            }
                        }
                    );
                } else {
                    console.log('Admin not found in users table');
                    connection.end();
                }
            }
        );
    });
});