const mysql = require('mysql2');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

// Create connection without specifying database (to create database first)
const connection = mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    multipleStatements: true
});

// Read SQL file
const sqlFile = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');

// Connect and execute SQL
connection.connect((err) => {
    if (err) {
        console.error('Error connecting to MySQL:', err);
        process.exit(1);
    }

    console.log('Connected to MySQL server');
    console.log('Creating database and tables...');

    connection.query(sqlFile, (err, results) => {
        if (err) {
            console.error('Error executing SQL:', err);
            connection.end();
            process.exit(1);
        }

        console.log('✓ Database created successfully');
        console.log('✓ Tables created successfully');
        console.log('✓ Sample data inserted');
        console.log('\nDefault credentials:');
        console.log('  Admin - Email: admin@edunova.edu, Password: admin123');
        console.log('  Student - Email: john.doe@example.com, Password: student123');
        console.log('\n⚠️  Please change default passwords after first login!');

        connection.end();
        console.log('\nDatabase initialization completed!');
    });
});
