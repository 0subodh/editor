require("dotenv").config();
const express = require("express");
const http = require("http");
const cors = require("cors");
const pool = require('./config/db');
const { Server } = require("socket.io");
const { v4: uuidv4 } = require("uuid");
const CryptoJS = require("crypto-js");
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');

const app = express();
const server = http.createServer(app);

// Configure CORS to allow frontend access
const io = require('socket.io')(server, {
  cors: {
    origin: process.env.FRONTEND_URL || "http://localhost:3000",
    methods: ["GET", "POST"]
  }
});

// Socket.io connection handler
io.on('connection', (socket) => {
  console.log('🔌 New client connected');

  // Handle joining template room
  socket.on('joinTemplateRoom', (data) => {
    const { templateId, userId, userName, userEmail, role } = data;
    const roomId = `template:${templateId}`;
    
    console.log(`👥 User ${userName} joining room ${roomId}`);
    
    // Join the room
    socket.join(roomId);
    
    // Broadcast user presence to others in the room
    socket.to(roomId).emit('userPresence', {
      type: 'joined',
      templateId,
      userId,
      userName,
      userEmail,
      role,
      timestamp: Date.now()
    });
  });

  // Handle content changes
  socket.on('templateContentChange', (data) => {
    const { templateId, content, userId, userName } = data;
    const roomId = `template:${templateId}`;
    
    console.log(`📝 Content update from ${userName} in ${roomId}`);
    
    // Broadcast to all clients except sender
    socket.to(roomId).emit('templateContentUpdate', {
      templateId,
      content,
      userId,
      userName,
      timestamp: Date.now()
    });
  });

  // Handle cursor position updates
  socket.on('templateCursorUpdate', (data) => {
    const { templateId, userId, userName, position } = data;
    const roomId = `template:${templateId}`;
    
    socket.to(roomId).emit('templateCursorUpdate', {
      templateId,
      userId,
      userName,
      position,
      timestamp: Date.now()
    });
  });

  // Handle leaving template room
  socket.on('leaveTemplateRoom', (data) => {
    const { templateId } = data;
    const roomId = `template:${templateId}`;
    
    console.log(`👋 Client leaving room ${roomId}`);
    socket.leave(roomId);
  });

  // Handle disconnection
  socket.on('disconnect', () => {
    console.log('👋 Client disconnected');
  });
});

app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    methods: ["GET", "POST", "PUT", "DELETE"],
  })
);
app.use(express.json());

// Create Nodemailer transporter with your SparkPost SMTP configuration
const transporter = nodemailer.createTransport({
  host: 'smtp.sparkpostmail.com',
  port: 2525,
  secure: false, // STARTTLS encryption
  auth: {
    user: 'SMTP_Injection',
    pass: process.env.SPARKPOST_PASSWORD
  },
  // Additional options for better compatibility
  tls: {
    ciphers: 'SSLv3'
  }
});

// Verify transporter configuration
transporter.verify((error, success) => {
  if (error) {
    console.error('SMTP configuration error:', error);
  } else {
    console.log('SMTP server is ready to take our messages');
  }
});

const SECRET_KEY = process.env.JWT_SECRET || 'your-very-secure-secret-key';
const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'your-very-secure-secret-key';

// Database operations
const dbOps = {
  // User Management
  async registerUser(orgId, email, password, firstName, lastName, role, department, template_approver, status = 'active') {
    const passwordHash = await bcrypt.hash(password, 10);
    const [result] = await pool.execute(
      'INSERT INTO users (organization_id, email, password_hash, first_name, last_name, role, department, template_approver, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [orgId, email, passwordHash, firstName, lastName, role, department, template_approver, status]
    );
    return result.insertId;
  },

  async loginUser(email) {
    const [users] = await pool.execute(
      'SELECT id, email, password_hash, first_name, last_name, role, department, template_approver, organization_id FROM users WHERE email = ? AND status = ?',
      [email, 'active']
    );
    return users[0];
  },

  async inviteUser(orgId, email, role, department, message, status) {
    const [result] = await pool.execute(
      'INSERT INTO invited_users (organization_id, email, role, department, message, status) VALUES (?, ?, ?, ?, ?, ?)',
      [orgId, email, role, department, message, status]
    );
    return result.insertId;
  },

  // Check if invitation exists
  async checkInvitation(token) {
    try {
      const decoded = jwt.verify(token, ENCRYPTION_KEY);
      
      const [invitations] = await pool.execute(
        'SELECT * FROM invited_users WHERE email = ? AND status = "invited"',
        [decoded.email]
      );
      
      if (invitations.length === 0) {
        return null;
      }
      
      return {
        ...invitations[0],
        ...decoded // Merge the decoded data from token
      };
    } catch (error) {
      console.error('Error checking invitation:', error);
      return null;
    }
  },

  async registerInvitedUser(orgId, email, password, firstName, lastName, role, department, status) {
    const hashedPassword = await bcrypt.hash(password, 10);
    
      // Update invitation status
      const [result] = await pool.execute(
        'UPDATE invited_users SET password_hash = ?, first_name = ?, last_name = ?, role = ?, department = ?, status = ? WHERE email = ? AND organization_id = ?',
        [hashedPassword, firstName, lastName, role, department, 'pending', email, orgId]
      );
      return result;
  },

  async updateUserProfile(userId, data) {
    const { firstName, lastName, email, department, status, template_approver } = data;
    await pool.execute(
      'UPDATE users SET first_name = ?, last_name = ?, email = ?, department = ?, status = ?, template_approver = ? WHERE id = ?',
      [firstName, lastName, email, department, status, template_approver, userId]
    );
  },

  async changeUserRole(userId, newRole) {
    await pool.execute('UPDATE users SET role = ? WHERE id = ?', [newRole, userId]);
  },

// Get Dashboard Data
  async listOrganizationUsers(userId) {
    const [orgResults] = await pool.execute(
      'SELECT organization_id FROM users WHERE id = ? AND status = ?',
      [userId, 'active']
    );

    const orgId = orgResults[0].organization_id;
    const [users] = await pool.execute(
      'SELECT * FROM users WHERE organization_id = ? AND status != ?',
      [orgId, 'inactive']
    );
    return users;
  },

  async listInvitedUsers(userId) {
    const [orgResults] = await pool.execute(
      'SELECT organization_id FROM users WHERE id = ? AND status = ?',
      [userId, 'active']
    );

    const orgId = orgResults[0].organization_id;
    const [users] = await pool.execute(
      'SELECT * FROM invited_users WHERE organization_id = ?',
      [orgId]
    );
    return users;
  },

  async getAllDocuments() {
    const [docs] = await pool.execute(
      'SELECT * FROM documents',
    );
    return docs;
  },

  async getUserAccessibleDocuments(userId) {
    const [docs] = await pool.execute(
      'SELECT * FROM documents d JOIN documentpermissions dp ON d.document_id = dp.document_id WHERE dp.user_id = ? AND dp.status = ?',
      [userId, 'active']
    );
    return docs;
  },

  async getTasks(userId) {
    const [tasks] = await pool.execute(
      `SELECT t.* FROM tasks t JOIN taskassignments ta ON t.id = ta.task_id WHERE ta.assigned_to = ? AND ta.status != 'completed'`
      [userId]
    );
    return tasks;
  },

  async getTemplates(userId) {
    const [templates] = await pool.execute(
      'SELECT t.* FROM templates t JOIN users u ON t.organization_id = u.organization_id WHERE u.id = ?',
      [userId]
    );
    return templates;
  },

  async getEvents(userId) {
    const [events] = await pool.execute(
      `SELECT e.* FROM events e JOIN eventparticipants ep ON e.id = ep.event_id WHERE ep.user_id = ? AND e.status = 'scheduled' AND e.end_time > NOW() ORDER BY e.start_time ASC`,
      [userId]
    );
    return events;
  },

  // Document Management
  async createDocument(data) {
    const { orgId, templateId, title, content, elements, createdBy, status = 'draft', coverPageData } = data;
    const docId = uuidv4();
    await pool.execute(
      'INSERT INTO documents (document_id, organization_id, template_id, title, content, elements, current_revision, created_by, status, cover_page_data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [docId, orgId, templateId, title, JSON.stringify(content || {}), JSON.stringify(elements || {}), 1.0, createdBy, status, JSON.stringify(coverPageData || {})]
    );
    return docId;
  },

  async updateDocumentStatus(docId, status) {
    await pool.execute(
      'UPDATE documents SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE document_id = ?',
      [status, docId]
    );
  },

  async getDocumentById(docId) {
    const [docs] = await pool.execute(
      'SELECT * FROM documents WHERE document_id = ?',
      [docId]
    );
    return docs[0];
  },

  async searchDocuments(searchTerm) {
    const [docs] = await pool.execute(
      'SELECT id, title, status FROM documents WHERE title LIKE ? OR content LIKE ?',
      [`%${searchTerm}%`, `%${searchTerm}%`]
    );
    return docs;
  },

  async getDocumentRevisionHistory(docId) {
    const [revisions] = await pool.execute(
      'SELECT dr.revision_number, dr.created_at, u.first_name, u.last_name FROM documentrevisions dr JOIN users u ON dr.created_by = u.id WHERE dr.document_id = ? ORDER BY dr.revision_number DESC',
      [docId]
    );
    return revisions;
  },

  async createDocumentRevision(docId, revisionNumber, content, elements, createdBy, status = 'draft') {
    await pool.execute(
      'INSERT INTO documentrevisions (document_id, revision_number, content, elements, created_by, status) VALUES (?, ?, ?, ?, ?, ?)',
      [docId, revisionNumber, JSON.stringify(content), JSON.stringify(elements), createdBy, status]
    );
  },

  // Document Permissions
  async addDocumentPermission(docId, userId, permissionType, assignedBy) {
    await pool.execute(
      'INSERT INTO documentpermissions (document_id, user_id, permission_type, assigned_by, status) VALUES (?, ?, ?, ?, ?)',
      [docId, userId, permissionType, assignedBy, 'active']
    );
  },

  async requestDocumentAccess(docId, requestedBy, permissionType) {
    await pool.execute(
      'INSERT INTO accessrequests (document_id, requested_by, requested_permission_type, status) VALUES (?, ?, ?, ?)',
      [docId, requestedBy, permissionType, 'pending']
    );
  },

  async getPendingAccessRequests(docId) {
    const [requests] = await pool.execute(
      'SELECT ar.id, ar.requested_by, ar.requested_permission_type, u.first_name, u.last_name, u.email FROM accessrequests ar JOIN users u ON ar.requested_by = u.id WHERE ar.document_id = ? AND ar.status = ?',
      [docId, 'pending']
    );
    return requests;
  },

  async approveAccessRequest(requestId, resolvedBy) {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      // Update request status
      await connection.execute(
        'UPDATE accessrequests SET status = ?, resolved_by = ?, resolved_at = CURRENT_TIMESTAMP WHERE id = ?',
        ['approved', resolvedBy, requestId]
      );

      // Get request details
      const [requests] = await connection.execute(
        'SELECT document_id, requested_by, requested_permission_type, resolved_by FROM accessrequests WHERE id = ?',
        [requestId]
      );
      const request = requests[0];

      // Create permission
      await connection.execute(
        'INSERT INTO documentpermissions (document_id, user_id, permission_type, assigned_by, status) VALUES (?, ?, ?, ?, ?)',
        [request.document_id, request.requested_by, request.requested_permission_type, request.resolved_by, 'active']
      );

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  // Template Management

  // Review Management
  async setupReviewStage(docId, stageOrder, stageType, isMandatory = true) {
    const [result] = await pool.execute(
      'INSERT INTO reviewstages (document_id, stage_order, stage_type, is_mandatory) VALUES (?, ?, ?, ?)',
      [docId, stageOrder, stageType, isMandatory ? 1 : 0]
    );
    return result.insertId;
  },

  async assignReviewer(stageId, userId, isMandatory = true) {
    await pool.execute(
      'INSERT INTO reviewassignments (review_stage_id, user_id, is_mandatory) VALUES (?, ?, ?)',
      [stageId, userId, isMandatory ? 1 : 0]
    );
  },

  async getPendingReviews(userId) {
    const [reviews] = await pool.execute(
      'SELECT d.document_id, d.title, rs.id AS review_stage_id FROM documents d JOIN reviewstages rs ON d.document_id = rs.document_id JOIN reviewassignments ra ON rs.id = ra.review_stage_id WHERE ra.user_id = ? AND ra.status = ?',
      [userId, 'pending']
    );
    return reviews;
  },

  // Task Management
  async createTask(orgId, title, description, dueDate, priority, createdBy) {
    const [result] = await pool.execute(
      'INSERT INTO tasks (organization_id, title, description, due_date, priority, created_by, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [orgId, title, description, dueDate, priority, createdBy, 'not_started']
    );
    return result.insertId;
  },

  async assignTask(taskId, assignedTo, assignedBy) {
    await pool.execute(
      'INSERT INTO taskassignments (task_id, assigned_to, assigned_by, status) VALUES (?, ?, ?, ?)',
      [taskId, assignedTo, assignedBy, 'pending']
    );
  },

  async completeTask(taskId, userId) {
    await pool.execute(
      'UPDATE taskassignments SET status = ?, completed_at = CURRENT_TIMESTAMP WHERE task_id = ? AND assigned_to = ?',
      ['completed', taskId, userId]
    );
    
    await pool.execute(`
      UPDATE tasks t
      SET status = 
        CASE
          WHEN (SELECT COUNT(*) FROM taskassignments WHERE task_id = t.id) = 
               (SELECT COUNT(*) FROM taskassignments WHERE task_id = t.id AND status = 'completed')
          THEN 'completed'
          WHEN (SELECT COUNT(*) FROM taskassignments WHERE task_id = t.id AND status = 'in_progress') > 0
          THEN 'in_progress'
          ELSE t.status
        END
      WHERE id = ?`, 
      [taskId]
    );
  },

  // Event Management
  async createEvent(orgId, title, description, startTime, endTime, createdBy) {
    const [result] = await pool.execute(
      'INSERT INTO events (organization_id, title, description, start_time, end_time, created_by, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [orgId, title, description, startTime, endTime, createdBy, 'scheduled']
    );
    return result.insertId;
  },

  async addEventParticipant(eventId, userId) {
    await pool.execute(
      'INSERT INTO eventparticipants (event_id, user_id, status) VALUES (?, ?, ?)',
      [eventId, userId, 'invited']
    );
  },

  async acceptEventInvitation(eventId, userId) {
    await pool.execute(
      'UPDATE eventparticipants SET status = ? WHERE event_id = ? AND user_id = ?',
      ['accepted', eventId, userId]
    );
  },

  async linkDocumentsToEvent(eventId, docId) {
    await pool.execute(
      'INSERT INTO eventdocuments (event_id, document_id) VALUES (?, ?)',
      [eventId, docId]
    );
  },

  // Notes and Comments
  async addNote(userId, docId, content, isPrivate = false) {
    const [result] = await pool.execute(
      'INSERT INTO notes (user_id, document_id, content, is_private) VALUES (?, ?, ?, ?)',
      [userId, docId, content, isPrivate ? 1 : 0]
    );
    return result.insertId;
  },

  async shareNote(noteId, recipientId) {
    await pool.execute(
      'INSERT INTO noterecipients (note_id, recipient_id, status) VALUES (?, ?, ?)',
      [noteId, recipientId, 'delivered']
    );
  },

  async markNoteAsRead(noteId, recipientId) {
    await pool.execute(
      'UPDATE noterecipients SET status = ?, read_at = CURRENT_TIMESTAMP WHERE note_id = ? AND recipient_id = ?',
      ['read', noteId, recipientId]
    );
  },

  // Organization Management
  async createOrganization(name, settings = {}) {
    const [result] = await pool.execute(
      'INSERT INTO organizations (name, settings) VALUES (?, ?)',
      [name, JSON.stringify(settings)]
    );
    return result.insertId;
  },

  async updateOrganizationSettings(orgId, settings) {
    await pool.execute(
      'UPDATE organizations SET settings = ? WHERE id = ?',
      [JSON.stringify(settings), orgId]
    );
  },

  // Audit Trail
  async addAuditRecord(orgId, userId, actionType, docId, details, ipAddress) {
    await pool.execute(
      'INSERT INTO audittrail (organization_id, user_id, action_type, document_id, details, ip_address) VALUES (?, ?, ?, ?, ?, ?)',
      [orgId, userId, actionType, docId, details, ipAddress]
    );
  },

  async getDocumentAuditTrail(docId) {
    const [records] = await pool.execute(
      'SELECT a.action_type, a.details, a.created_at, u.first_name, u.last_name FROM audittrail a JOIN users u ON a.user_id = u.id WHERE a.document_id = ? ORDER BY a.created_at DESC',
      [docId]
    );
    return records;
  }
};

//Middlewares
// token cleanup on server startup
const cleanupExpiredTokens = async () => {
  try {
    await pool.execute('DELETE FROM refresh_tokens WHERE expires_at < NOW()');
    console.log('Expired tokens cleaned up');
  } catch (error) {
    console.error('Error cleaning up tokens:', error);
  }
};

function getRandomColor() {
  const letters = '0123456789ABCDEF';
  let color = '#';
  for (let i = 0; i < 6; i++) {
    color += letters[Math.floor(Math.random() * 16)];
  }
  return color;
}

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }
  
  try {
    const decoded = jwt.verify(token, process.env.ACCESS_SECRET);
    req.user = decoded;
    next();
  } catch (error) {
    return res.status(401).json({ error: 'Invalid token' });
  }
};

// Create invitation link with encrypted data
const generateInvitationToken = (data) => {
  // Only include necessary fields and set expiration
  const tokenData = {
    email: data.email,
    role: data.role,
    department: data.department,
    orgId: data.orgId,
    exp: Math.floor(Date.now() / 1000) + (7 * 24 * 60 * 60) // 7 days expiration
  };
  
  return jwt.sign(tokenData, ENCRYPTION_KEY);
};

// ==================== HELPER FUNCTIONS ====================

// Helper function to calculate folder path
async function calculateFolderPath(categoryId, parentCategoryId, connection) {
  const db = connection || pool;
  
  if (!parentCategoryId) {
    return categoryId.toString();
  }
  
  const query = `
    SELECT folder_path FROM template_categories
    WHERE category_id = ?
  `;
  
  const [results] = await db.execute(query, [parentCategoryId]);
  
  if (results.length === 0 || !results[0].folder_path) {
    return categoryId.toString();
  }
  
  return `${results[0].folder_path}/${categoryId}`;
}

// Helper function to build folder path for a category
function buildFolderPath(category, allCategories) {
  if (!category.parent_category_id) {
    return category.category_id.toString();
  }
  
  const parentIds = [];
  let currentCategory = category;
  
  // Build path by traversing up the hierarchy
  while (currentCategory.parent_category_id) {
    parentIds.unshift(currentCategory.category_id);
    const nextParent = allCategories.find(c => c.category_id === currentCategory.parent_category_id);
    if (!nextParent) break;
    currentCategory = nextParent;
  }
  
  // Add the root parent
  parentIds.unshift(currentCategory.category_id);
  
  return parentIds.join('/');
}

// Check for circular references
async function checkCircularReference(categoryId, parentId) {
  // Get all ancestors of the potential parent
  const ancestors = await getCategoryAncestors(parentId);
  // If the category ID is in the ancestors, it would create a circular reference
  return ancestors.some(ancestor => ancestor.category_id.toString() === categoryId.toString());
}

// Get all ancestors of a category
async function getCategoryAncestors(categoryId) {
  const ancestors = [];
  let currentId = categoryId;
  
  while (currentId) {
    const query = `
      SELECT parent_category_id FROM template_categories
      WHERE category_id = ?
    `;
    
    const [results] = await pool.execute(query, [currentId]);
    
    if (results.length === 0 || !results[0].parent_category_id) {
      break;
    }
    
    currentId = results[0].parent_category_id;
    ancestors.push({ category_id: currentId });
  }
  
  return ancestors;
}

// Update paths of all child categories when a parent's path changes
async function updateChildrenPaths(parentId, connection) {
  const db = connection || pool;
  
  // Get direct children
  const childrenQuery = `
    SELECT category_id, parent_category_id FROM template_categories
    WHERE parent_category_id = ?
  `;
  
  const [children] = await db.execute(childrenQuery, [parentId]);
  
  for (const child of children) {
    // Calculate new path for this child
    const newPath = await calculateFolderPath(child.category_id, child.parent_category_id, db);
    
    // Update the child's path
    const updateQuery = `
      UPDATE template_categories
      SET folder_path = ?
      WHERE category_id = ?
    `;
    
    await db.execute(updateQuery, [newPath, child.category_id]);
    
    // Recursively update all descendants
    await updateChildrenPaths(child.category_id, db);
  }
}

// ========================= API ROUTES ========================

// Create Organization
app.post('/api/organization/register', async (req, res) => {
  try {
    const { name, settings } = req.body;
    const orgId = await dbOps.createOrganization(name, settings);
    res.status(201).json({ id: orgId, message: 'Organization registered successfully' });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// User routes
app.post('/api/users/register', async (req, res) => {
  try {
    const { orgId, email, password, firstName, lastName, role } = req.body;
    const department = null;
    const template_approver = 'no';
    const userId = await dbOps.registerUser(orgId, email, password, firstName, lastName, role, department, template_approver);
    res.status(201).json({ id: userId, message: 'User registered successfully' });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// Verify invitation token endpoint
app.get('/api/invitations/verify/:token', async (req, res) => {
  try {
    const { token } = req.params;
    const invitation = await dbOps.checkInvitation(token);
    
    if (!invitation) {
      return res.status(404).json({ error: 'Invalid or expired invitation' });
    }
    
    // Return relevant invitation data (excluding sensitive info)
    res.json({
      email: invitation.email,
      role: invitation.role,
      department: invitation.department,
      orgId: invitation.orgId
    });
  } catch (error) {
    console.error('Error verifying invitation:', error);
    res.status(500).json({ error: 'Failed to verify invitation' });
  }
});

// Register invited user endpoint
app.post('/api/invitations/register', async (req, res) => {
  try {
    const { token, firstName, lastName, password } = req.body;
    
    if (!token || !firstName || !lastName || !password) {
      return res.status(400).json({ error: 'All fields are required' });
    }
    
    // Verify and decode the invitation token
    const invitation = await dbOps.checkInvitation(token);
    
    if (!invitation) {
      return res.status(404).json({ error: 'Invalid or expired invitation' });
    }
    
    // Register the invited user
    const userData = await dbOps.registerInvitedUser(
      invitation.orgId,
      invitation.email,
      password,
      firstName,
      lastName,
      invitation.role || null,
      invitation.department || null
    );
    
    res.status(201).json({
      user: userData,
      message: 'Registration successful'
    });
  } catch (error) {
    console.error('Error registering invited user:', error);
    res.status(500).json({ error: 'Failed to register user' });
  }
});

app.post('/api/users/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await dbOps.loginUser(email);
    
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    
    // In production, generate JWT token here
    const userData = { ...user };
    delete userData.password_hash;
    
    // Generate tokens
    const accessToken = jwt.sign(
      { userId: user.id, email: user.email },
      process.env.ACCESS_SECRET,
      { expiresIn: '7d' }
    );
    
    const refreshToken = jwt.sign(
      { userId: user.id },
      process.env.REFRESH_SECRET,
      { expiresIn: '7d' }
    );
    
    // Store refresh token in database
    await pool.execute(
      'INSERT INTO refresh_tokens (user_id, token, expires_at) VALUES (?, ?, ?)',
      [user.id, refreshToken, new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)]
    );
    
    // Return both tokens and user data
    res.json({
      accessToken,
      refreshToken,
      user: userData
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

// Password verification endpoint
app.post('/api/verify-password', authenticateToken, async (req, res) => {
  try {
    const { userId, password } = req.body;
    
    // 1. Get the user from MySQL database
    const [users] = await pool.query(
      'SELECT * FROM users WHERE id = ?', 
      [userId]
    );
    
    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    const user = users[0];
    
    // 2. Verify the password
    const isMatch = await bcrypt.compare(password, user.password_hash);
    
    if (!isMatch) {
      return res.status(401).json({ verified: false, error: 'Incorrect password' });
    }
    
    // 3. If successful
    res.json({ verified: true });
    
  } catch (error) {
    console.error('Password verification error:', error);
    res.status(500).json({ error: 'Password verification failed' });
  }
});

// Add this route to get current user data
app.get('/api/users/me', authenticateToken, async (req, res) => {
  try {
    const [user] = await pool.execute(
      'SELECT id, email, first_name, last_name, role, template_approver, organization_id FROM users WHERE id = ?',
      [req.user.userId]
    );
    
    if (!user.length) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    res.json({
      id: user[0].id,
      email: user[0].email,
      firstName: user[0].first_name,
      lastName: user[0].last_name,  
      role: user[0].role,
      orgId: user[0].organization_id,
      template_approver: user[0].template_approver
    });
  } catch (error) {
    console.error('Error fetching user:', error);
    res.status(500).json({ error: 'Failed to fetch user data' });
  }
});

// Add this route to handle logouts
app.post('/api/auth/logout', async (req, res) => {
  try {
    const { refreshToken } = req.body;
    
    if (!refreshToken) {
      return res.status(400).json({ error: 'Refresh token required' });
    }
    
    // Delete the refresh token from database
    await pool.execute(
      'DELETE FROM refresh_tokens WHERE token = ?',
      [refreshToken]
    );
    
    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Logout failed' });
  }
});

app.post('/api/auth/refresh', async (req, res) => {
  try {
    const { refreshToken } = req.body;
    
    if (!refreshToken) {
      return res.status(401).json({ error: 'Refresh token required' });
    }

    // Verify refresh token
    const decoded = jwt.verify(refreshToken, process.env.REFRESH_SECRET);
    
    // Check if refresh token exists in DB
    const [validToken] = await pool.execute(
      'SELECT * FROM refresh_tokens WHERE token = ? AND user_id = ? AND expires_at > NOW()',
      [refreshToken, decoded.userId]
    );
    
    if (!validToken.length) {
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }
    
    // Get user data
    const [user] = await pool.execute(
      'SELECT id, email FROM users WHERE id = ?',
      [decoded.userId]
    );
    
    if (!user.length) {
      return res.status(401).json({ error: 'User not found' });
    }
    
    // Generate new access token
    const newAccessToken = jwt.sign(
      { userId: user[0].id, email: user[0].email },
      process.env.ACCESS_SECRET,
      { expiresIn: '15m' }
    );
    
    res.json({ accessToken: newAccessToken });
  } catch (error) {
    console.error('Token refresh error:', error);
    res.status(401).json({ error: 'Token refresh failed' });
  }
});

// Routes for Dashboard Get requests
//Route Get Users
app.get('/api/org_members/:userId', authenticateToken, async (req, res) => {
  try {
    const users = await dbOps.listOrganizationUsers(req.params.userId);
    
    // Remove sensitive data
    const sanitizedUsers = users.map(user => {
      const { password_hash, ...userData } = user;
      return userData;
    });
    
    res.json(sanitizedUsers);
  } catch (error) {
    console.error('Error fetching team members:', error);
    res.status(500).json({ error: 'Failed to fetch team members' });
  }
});

//Route Get Invited Users
app.get('/api/invited_users/:userId', authenticateToken, async (req, res) => {
  try {
    const users = await dbOps.listInvitedUsers(req.params.userId);
        
    res.json(users);
  } catch (error) {
    console.error('Error fetching invited members:', error);
    res.status(500).json({ error: 'Failed to fetch invited members' });
  }
});

//Route Get Documents
app.get('/api/all-docs', authenticateToken, async (req, res) => {
  try {
    const docs = await dbOps.getAllDocuments();
    res.json(docs);
  } catch (error) {
    console.error('Error fetching documents:', error);
    res.status(500).json({ error: 'Failed to fetch documents' });
  }
});

app.get('/api/my-docs/:userId', authenticateToken, async (req, res) => {
  try {
    const docs = await dbOps.getUserAccessibleDocuments(req.params.userId);
    res.json(docs);
  } catch (error) {
    console.error('Error fetching documents:', error);
    res.status(500).json({ error: 'Failed to fetch documents' });
  }
});

//Route Get Tasks
app.get('/api/tasks/:userId', authenticateToken, async (req, res) => {
  try {
    const [tasks] = await pool.execute(
      `SELECT t.* FROM tasks t 
       JOIN taskassignments ta ON t.id = ta.task_id 
       WHERE ta.assigned_to = ? AND ta.status != 'completed'`,
      [req.params.userId]
    );
    res.json(tasks);
  } catch (error) {
    console.error('Error fetching tasks:', error);
    res.status(500).json({ error: 'Failed to fetch tasks' });
  }
});

/* app.get('/api/notifications/:userId', authenticateToken, async (req, res) => {
  try {
    const [notifications] = await pool.execute(
      `SELECT * FROM notifications 
       WHERE user_id = ? AND status = 'unread' 
       ORDER BY created_at DESC LIMIT 10`,
      [req.params.userId]
    );
    res.json(notifications);
  } catch (error) {
    console.error('Error fetching notifications:', error);
    res.status(500).json({ error: 'Failed to fetch notifications' });
  }
}); */

//Route Get Events
app.get('/api/calendar-events/:userId', authenticateToken, async (req, res) => {
  try {
    const events = await dbOps.getEvents(req.params.userId);
    res.json(events);
  } catch (error) {
    console.error('Error fetching calendar events:', error);
    res.status(500).json({ error: 'Failed to fetch calendar events' });
  }
});

//Route Get Audit Trail
app.get('/api/activity-log/:userId', authenticateToken, async (req, res) => {
  try {
    const [activities] = await pool.execute(
      `SELECT a.* FROM audittrail a
       WHERE a.user_id = ?
       ORDER BY a.created_at DESC LIMIT 20`,
      [req.params.userId]
    );
    res.json(activities);
  } catch (error) {
    console.error('Error fetching activity log:', error);
    res.status(500).json({ error: 'Failed to fetch activity log' });
  }
});

// ==================== TEMPLATES ROUTES ====================

//Route Get Templates
app.get('/api/templates/:userId', authenticateToken, async (req, res) => {
  try {
    // Assuming templates are organization-wide
    const templates = await dbOps.getTemplates(req.params.userId);
    res.json(templates);
  } catch (error) {
    console.error('Error fetching templates:', error);
    res.status(500).json({ error: 'Failed to fetch templates' });
  }
});

// Get a specific template by ID
app.get('/api/get_template/:templateId', authenticateToken, async (req, res) => {
  try {
    const templateId = req.params.templateId;
    
    const [templates] = await pool.execute(
      'SELECT * FROM templates WHERE id = ?',
      [templateId]
    );
    
    if (templates.length === 0) {
      return res.status(404).json({ error: 'Template not found' });
    }
    
    res.json(templates[0]);
  } catch (error) {
    console.error('Error fetching template:', error);
    res.status(500).json({ error: 'Failed to fetch template' });
  }
});

// Get only the latest template content (from comments.content or content field)
app.get('/api/get_template_content/:templateId', authenticateToken, async (req, res) => {
  try {
    const templateId = req.params.templateId;
    const [rows] = await pool.execute(
      'SELECT content, comments FROM templates WHERE id = ?',
      [templateId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Template not found' });
    }

    const row = rows[0];
    let finalContent = '';

    // Prefer comments.content if present
    if (row.comments) {
      try {
        const commentsData = JSON.parse(row.comments);
        if (commentsData && typeof commentsData.content === 'string') {
          finalContent = commentsData.content;
        }
      } catch (e) {
        // ignore parse errors, fallback below
      }
    }

    // Fallback to content field
    if (!finalContent && row.content) {
      finalContent = row.content;
    }

    return res.json({ success: true, content: finalContent || '' });
  } catch (error) {
    console.error('Error fetching template content:', error);
    return res.status(500).json({ success: false, error: 'Failed to fetch template content' });
  }
});

// Debug endpoint to check comments in templates
app.get('/api/debug_template_comments/:templateId', authenticateToken, async (req, res) => {
  try {
    const templateId = req.params.templateId;
    
    const [templates] = await pool.execute(
      'SELECT id, name, content, comments FROM templates WHERE id = ?',
      [templateId]
    );
    
    if (templates.length === 0) {
      return res.status(404).json({ error: 'Template not found' });
    }
    
    const template = templates[0];
    let parsedContent = null;
    let parsedComments = null;
    
    // Parse content
    if (template.content) {
      try {
        parsedContent = JSON.parse(template.content);
      } catch (e) {
        parsedContent = { error: 'Failed to parse content', raw: template.content };
      }
    }
    
    // Parse comments
    if (template.comments) {
      try {
        parsedComments = JSON.parse(template.comments);
      } catch (e) {
        parsedComments = { error: 'Failed to parse comments', raw: template.comments };
      }
    }
    
    res.json({
      id: template.id,
      name: template.name,
      content: parsedContent,
      comments: parsedComments,
      debug: {
        hasContent: !!template.content,
        hasComments: !!template.comments,
        contentType: typeof template.content,
        commentsType: typeof template.comments,
        commentsLength: template.comments ? template.comments.length : 0,
        contentLength: template.content ? template.content.length : 0
      }
    });
  } catch (error) {
    console.error('Error fetching template for debug:', error);
    res.status(500).json({ error: 'Failed to fetch template debug info' });
  }
});

app.post('/api/newtemplate', authenticateToken, async (req, res) => {
  try {
    const { 
      name, 
      description, 
      created_by, 
      organization_id, 
      category_id, 
      approvers, 
      impact, 
      locked_elements, 
      allowAttachments, 
      includeTableOfContents, 
      content, 
      comments,
      notes, 
      status,
      version,
      template_approvers 
    } = req.body;
    
    if (!name || !created_by || !organization_id) {
      return res.status(400).json({ 
        success: false, 
        message: 'Missing required fields' 
      });
    }
    
    // Initialize category_id as null if not provided
    let finalCategoryId = category_id || null;
    
    // If category_id is provided, verify it exists and belongs to the organization
    if (finalCategoryId) {
      const categoryCheckQuery = `
        SELECT category_id FROM template_categories
        WHERE category_id = ? AND organization_id = ?
      `;
      
      const [categories] = await pool.execute(categoryCheckQuery, [finalCategoryId, organization_id]);
      
      if (categories.length === 0) {
        return res.status(404).json({ 
          success: false,
          error: 'Category not found' 
        });
      }
    }
    
    const templateId = uuidv4();

    // Create template structure with additional fields
    const templateStructure = {
      locked_elements: locked_elements || {},
      allowAttachments: allowAttachments || false,
      includeTableOfContents: includeTableOfContents || false
    };

    await pool.execute(
      `INSERT INTO templates 
      (id, organization_id, name, description, content, template_structure, required_approvers, impact, notes, template_approvers, comments, created_by, category_id, created_at, updated_at, status, version) 
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW(), ?, ?)`,
      [ 
        templateId, 
        organization_id, 
        name, 
        description || null, 
        content ? JSON.stringify(content) : null, 
        JSON.stringify(templateStructure), 
        approvers ? JSON.stringify(approvers) : '[]', 
        impact ? JSON.stringify(impact) : null, 
        notes || null, 
        template_approvers ? JSON.stringify(template_approvers) : null, 
        comments ? JSON.stringify(comments) : null, 
        created_by, 
        finalCategoryId, 
        status || 'draft',
        version
      ]
    );

    return res.status(201).json({ 
      success: true, 
      message: 'Template created successfully', 
      templateId: templateId 
    });
  } catch (error) {
    console.error('Error creating template:', error);
    return res.status(500).json({ 
      success: false, 
      message: 'Server error while creating template' 
    });
  }
});

  app.put('/api/update_template/:templateId', authenticateToken, async (req, res) => {
    try {
      const templateId = req.params.templateId;
      const { 
        name,
        description,
        category_id,
        content, 
        comments,
        notes,
        template_approvers,
        status, 
        approvers, 
        impact, 
        locked_elements, 
        allowAttachments, 
        includeTableOfContents,
        version,
        revision_parent_id
      } = req.body;
      
      // Validate template ID
      if (!templateId) {
        return res.status(400).json({ 
          success: false,
          error: 'Invalid template ID' 
        });
      }
      
      // Build query parts
      let updateParts = [];
      let params = [];
      
      // Handle basic fields
      if (name !== undefined) {
        updateParts.push('name = ?');
        params.push(name);
      }
      
      if (description !== undefined) {
        updateParts.push('description = ?');
        params.push(description);
      }
      
      if (category_id !== undefined) {
        updateParts.push('category_id = ?');
        params.push(category_id);
      }
      
      if (notes !== undefined) {
        updateParts.push('notes = ?');
        params.push(notes);
      }
      
      // Handle content update
      if (content !== undefined) {
        updateParts.push('content = ?');
        params.push(content ? JSON.stringify(content) : null);
      }
      
      // Handle comments update - properly handle direct comments field
      if (comments !== undefined) {
        updateParts.push('comments = ?');
        params.push(comments ? JSON.stringify(comments) : null);
      }

      // Handle template structure updates
      let templateStructureUpdates = {};
      
      if (locked_elements !== undefined) {
        templateStructureUpdates.locked_elements = locked_elements;
      }
      
      if (allowAttachments !== undefined) {
        templateStructureUpdates.allowAttachments = allowAttachments;
      }
      
      if (includeTableOfContents !== undefined) {
        templateStructureUpdates.includeTableOfContents = includeTableOfContents;
      }
      
      // Only fetch current template structure if we have updates to merge
      if (Object.keys(templateStructureUpdates).length > 0) {
        const [currentTemplate] = await pool.execute(
          'SELECT template_structure FROM templates WHERE id = ?',
          [templateId]
        );
        
        let currentStructure = {};
        if (currentTemplate.length > 0 && currentTemplate[0].template_structure) {
          try {
            currentStructure = JSON.parse(currentTemplate[0].template_structure);
          } catch (e) {
            console.error('Error parsing template structure:', e);
            currentStructure = {};
          }
        }
        
        // Merge updates
        const updatedStructure = { ...currentStructure, ...templateStructureUpdates };
        updateParts.push('template_structure = ?');
        params.push(JSON.stringify(updatedStructure));
      }
      
      // Handle approvers update
      if (approvers !== undefined) {
        updateParts.push('required_approvers = ?');
        params.push(approvers ? JSON.stringify(approvers) : '[]');
      }
      
      // Handle impact update
      if (impact !== undefined) {
        updateParts.push('impact = ?');
        params.push(impact ? JSON.stringify(impact) : null);
      }
      
      // Handle status
      if (status !== undefined) {
        updateParts.push('status = ?');
        params.push(status || 'draft');
      }

      // Handle status
      if (version !== undefined) {
        updateParts.push('version = ?');
        params.push(version || '1');
      }

      // Handle status
      if (revision_parent_id !== undefined) {
        updateParts.push('revision_parent_id = ?');
        params.push(revision_parent_id || null);
      }

      // Handle approvers update
      if (template_approvers !== undefined) {
        updateParts.push('template_approvers = ?');
        params.push(template_approvers ? JSON.stringify(template_approvers) : '[]');
      }

      // Add updated_at timestamp
      updateParts.push('updated_at = CURRENT_TIMESTAMP');
      
      // Check if we have any fields to update
      if (updateParts.length === 0) {
        return res.status(400).json({ 
          success: false,
          error: 'No valid fields to update' 
        });
      }
      
      // Add template ID to params for WHERE clause
      params.push(templateId);
      
      // Execute the query
      const [result] = await pool.execute(
        `UPDATE templates SET ${updateParts.join(', ')} WHERE id = ?`,
        params
      );
      
      // Check if any rows were affected
      if (result.affectedRows === 0) {
        return res.status(404).json({ 
          success: false,
          error: 'Template not found or no changes made' 
        });
      }
      
      res.json({ 
        success: true, 
        message: 'Template updated successfully',
        templateId: templateId
      });
      
    } catch (error) {
      console.error('Error updating template:', error);
      res.status(500).json({ 
        success: false,
        error: 'Failed to update template',
        details: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  });

// Real-time template content update endpoint for collaboration
app.put('/api/update_template_content/:templateId', authenticateToken, async (req, res) => {
  console.log('\n=== TEMPLATE SAVE REQUEST START ===');
  console.log('💾 Template save endpoint called at:', new Date().toISOString());
  
  try {
    const templateId = req.params.templateId;
    const { content, userId } = req.body;
    
    console.log('📝 Request details:', {
      templateId,
      userId,
      contentLength: content ? content.length : 0,
      contentPreview: content ? content.substring(0, 100) + '...' : 'No content',
      hasAuthHeader: !!req.headers.authorization,
      contentType: req.headers['content-type'],
      userAgent: req.headers['user-agent']?.substring(0, 50) + '...',
      requestBodyKeys: Object.keys(req.body)
    });
    
    if (!templateId) {
      return res.status(400).json({ 
        success: false,
        error: 'Template ID is required' 
      });
    }
    
    // Get current template data to understand the structure
    console.log('🔍 Querying database for template:', templateId);
    const [currentTemplate] = await pool.execute(
      'SELECT content, comments FROM templates WHERE id = ?',
      [templateId]
    );
    
    console.log('📁 Database query result:', {
      found: currentTemplate.length > 0,
      templateExists: !!currentTemplate[0],
      hasContent: currentTemplate[0] ? !!currentTemplate[0].content : false,
      hasComments: currentTemplate[0] ? !!currentTemplate[0].comments : false,
      currentContentLength: currentTemplate[0] ? (currentTemplate[0].content?.length || 0) : 0
    });
    
    if (currentTemplate.length === 0) {
      console.log('❌ Template not found in database:', templateId);
      return res.status(404).json({ 
        success: false,
        error: 'Template not found' 
      });
    }
    
    // Parse existing comments/suggestions to preserve them
    let existingComments = [];
    let existingSuggestions = [];
    
    try {
      if (currentTemplate[0].comments) {
        const commentsData = JSON.parse(currentTemplate[0].comments);
        existingComments = commentsData.comments || [];
        existingSuggestions = commentsData.suggestions || [];
      }
    } catch (e) {
      console.warn('Could not parse existing comments:', e.message);
    }
    
    // Create updated comments structure with new content
    const updatedCommentsData = {
      content: content || '',
      comments: existingComments,
      suggestions: existingSuggestions,
      lastModified: new Date().toISOString(),
      lastModifiedBy: userId
    };
    
    // Prepare JSON-safe content for column constraints (store as object)
    const contentJsonString = JSON.stringify({ content: content || '' });

    // Update both content and comments fields to ensure compatibility
    const [result] = await pool.execute(
      'UPDATE templates SET content = ?, comments = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [contentJsonString, JSON.stringify(updatedCommentsData), templateId]
    );

    console.log('🧪 Update result:', { affectedRows: result.affectedRows, changedRows: result.changedRows, warningStatus: result.warningStatus });
    
    if (result.affectedRows === 0) {
      return res.status(404).json({ 
        success: false,
        error: 'Template not found' 
      });
    }

    // Re-read the row to confirm persistence
    const [verifyRows] = await pool.execute(
      'SELECT content, comments, updated_at FROM templates WHERE id = ?',
      [templateId]
    );

    const persistedContent = verifyRows[0]?.content || '';
    console.log(`✅ Template content saved successfully:`, {
      templateId,
      requestedContentLength: content ? content.length : 0,
      persistedContentLength: persistedContent.length,
      commentsCount: existingComments.length,
      suggestionsCount: existingSuggestions.length,
      updated_at: verifyRows[0]?.updated_at
    });
    
    const responseData = { 
      success: true, 
      message: 'Template content updated successfully',
      templateId: templateId,
      contentLength: (content || '').length,
      savedAt: new Date().toISOString(),
      persisted: true
    };
    
    console.log('✅ Sending success response:', responseData);
    console.log('=== TEMPLATE SAVE REQUEST END ===\n');
    
    res.json(responseData);
    
  } catch (error) {
    console.error('❌ Error updating template content:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to update template content',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

app.put('/api/update_content/:templateId', authenticateToken, async (req, res) => {
  try {
    const templateId = req.params.templateId;
    const { comments } = req.body;
    
    // Validate template ID and comments
    if (!templateId) {
      return res.status(400).json({ 
        success: false,
        error: 'Invalid template ID' 
      });
    }
    
    if (comments === undefined) {
      return res.status(400).json({ 
        success: false,
        error: 'Comments data is required' 
      });
    }
    
    // Also update the content field if the comments contain content
    let commentsData;
    try {
      commentsData = JSON.parse(comments);
    } catch (e) {
      commentsData = { content: "", comments: [] };
    }
    
    // If we have content in the comments data, update both fields
    if (commentsData && commentsData.content) {
      const [result] = await pool.execute(
        'UPDATE templates SET comments = ?, content = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [comments, comments, templateId]
      );
      
      // Check if any rows were affected
      if (result.affectedRows === 0) {
        return res.status(404).json({ 
          success: false,
          error: 'Template not found or no changes made' 
        });
      }
    } else {
      // Otherwise just update comments
      const [result] = await pool.execute(
        'UPDATE templates SET comments = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [comments, templateId]
      );
      
      // Check if any rows were affected
      if (result.affectedRows === 0) {
        return res.status(404).json({ 
          success: false,
          error: 'Template not found or no changes made' 
        });
      }
    }
    
    res.json({ 
      success: true, 
      message: 'Comments updated successfully',
      templateId: templateId
    });
    
  } catch (error) {
    console.error('Error updating comments:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to update comments',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Review endpoint - Fixed
app.put('/api/template_review/:templateId', authenticateToken, async (req, res) => {
  try {
    const templateId = req.params.templateId;
    const { userId, userEmail, userName } = req.body;
    
    if (!templateId || !userId || !userEmail) {
      return res.status(400).json({ 
        success: false,
        error: 'Template ID and user information are required' 
      });
    }
    
    // Get current template data
    const [templateResult] = await pool.execute(
      'SELECT template_approvers, status FROM templates WHERE id = ?',
      [templateId]
    );
    
    if (templateResult.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Template not found'
      });
    }
    
    const currentTemplate = templateResult[0];
    
    // Parse template_approvers
    let templateApprovers = { reviewers: [], approvers: [] };
    try {
      templateApprovers = currentTemplate.template_approvers ? 
        JSON.parse(currentTemplate.template_approvers) : { reviewers: [], approvers: [] };
    } catch (e) {
      console.error('Error parsing template_approvers:', e);
    }
    
    // Find and update reviewer status
    const reviewerIndex = templateApprovers.reviewers.findIndex(
      reviewer => reviewer.userId === userId || reviewer.email === userEmail
    );
    
    if (reviewerIndex === -1) {
      return res.status(403).json({
        success: false,
        error: 'User is not authorized to review this template'
      });
    }
    
    // Update reviewer status
    templateApprovers.reviewers[reviewerIndex] = {
      ...templateApprovers.reviewers[reviewerIndex],
      status: 'Reviewed',
      reviewedAt: new Date().toISOString()
    };
    
    // Check if all reviewers have reviewed
    const allReviewed = templateApprovers.reviewers.every(r => r.status === 'Reviewed');
    const newStatus = allReviewed ? 'reviewed' : 'pending_review';
    
    // Update template
    await pool.execute(
      `UPDATE templates 
       SET template_approvers = ?, 
           status = ?,
           updated_at = CURRENT_TIMESTAMP 
       WHERE id = ?`,
      [JSON.stringify(templateApprovers), newStatus, templateId]
    );
    
    res.json({
      success: true,
      message: 'Template reviewed successfully',
      templateId: templateId,
      status: newStatus,
      templateApprovers: templateApprovers
    });
    
  } catch (error) {
    console.error('Error reviewing template:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to review template',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Approve endpoint
app.put('/api/template_approve/:templateId', authenticateToken, async (req, res) => {
  try {
    const templateId = req.params.templateId;
    const { userId, userEmail, userName } = req.body;
    
    if (!templateId || !userId || !userEmail) {
      return res.status(400).json({ 
        success: false,
        error: 'Template ID and user information are required' 
      });
    }
    
    // Get current template data
    const [templateResult] = await pool.execute(
      'SELECT template_approvers, status FROM templates WHERE id = ?',
      [templateId]
    );
    
    if (templateResult.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Template not found'
      });
    }
    
    const currentTemplate = templateResult[0];
    
    // Parse template_approvers
    let templateApprovers = { reviewers: [], approvers: [] };
    try {
      templateApprovers = currentTemplate.template_approvers ? 
        JSON.parse(currentTemplate.template_approvers) : { reviewers: [], approvers: [] };
    } catch (e) {
      console.error('Error parsing template_approvers:', e);
    }
    
    // Find and update approver status
    const approverIndex = templateApprovers.approvers.findIndex(
      approver => approver.userId === userId || approver.email === userEmail
    );
    
    if (approverIndex === -1) {
      return res.status(403).json({
        success: false,
        error: 'User is not authorized to approve this template'
      });
    }
    
    // Update approver status
    templateApprovers.approvers[approverIndex] = {
      ...templateApprovers.approvers[approverIndex],
      status: 'Approved',
      approvedAt: new Date().toISOString()
    };
    
    // Check if all approvers have approved
    const allApproved = templateApprovers.approvers.every(a => a.status === 'Approved');
    const newStatus = allApproved ? 'approved' : 'pending_approval';
    
    // Update template
    await pool.execute(
      `UPDATE templates 
       SET template_approvers = ?, 
           status = ?,
           updated_at = CURRENT_TIMESTAMP 
       WHERE id = ?`,
      [JSON.stringify(templateApprovers), newStatus, templateId]
    );
    
    res.json({
      success: true,
      message: 'Template approved successfully',
      templateId: templateId,
      status: newStatus,
      templateApprovers: templateApprovers
    });
    
  } catch (error) {
    console.error('Error approving template:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to approve template',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Reject endpoint
app.put('/api/template_reject/:templateId', authenticateToken, async (req, res) => {
  try {
    const templateId = req.params.templateId;
    const { userId, userEmail, userName, comment } = req.body;
    
    if (!templateId || !userId || !userEmail) {
      return res.status(400).json({ 
        success: false,
        error: 'Template ID and user information are required' 
      });
    }
    
    // Get current template data
    const [templateResult] = await pool.execute(
      'SELECT template_approvers, status FROM templates WHERE id = ?',
      [templateId]
    );
    
    if (templateResult.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Template not found'
      });
    }
    
    const currentTemplate = templateResult[0];
    
    // Parse template_approvers
    let templateApprovers = { reviewers: [], approvers: [] };
    try {
      templateApprovers = currentTemplate.template_approvers ? 
        JSON.parse(currentTemplate.template_approvers) : { reviewers: [], approvers: [] };
    } catch (e) {
      console.error('Error parsing template_approvers:', e);
    }
    
    // Find and update approver status
    const approverIndex = templateApprovers.approvers.findIndex(
      approver => approver.userId === userId || approver.email === userEmail
    );
    
    if (approverIndex === -1) {
      return res.status(403).json({
        success: false,
        error: 'User is not authorized to reject this template'
      });
    }
    
    // Update approver status
    templateApprovers.approvers[approverIndex] = {
      ...templateApprovers.approvers[approverIndex],
      status: 'Rejected',
      rejectedAt: new Date().toISOString(),
      comment: comment || ''
    };
        
    // Update template
    await pool.execute(
      `UPDATE templates 
       SET template_approvers = ?, 
           updated_at = CURRENT_TIMESTAMP 
       WHERE id = ?`,
      [JSON.stringify(templateApprovers), templateId]
    );
    
    res.json({
      success: true,
      message: 'Template rejected successfully',
      templateId: templateId,
      status: newStatus,
      templateApprovers: templateApprovers
    });
    
  } catch (error) {
    console.error('Error rejecting template:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to reject template',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Update Template Status
app.put('/api/templates/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    // Validate template ID
    if (!id) {
      return res.status(400).json({
        success: false,
        message: 'Template ID is required'
      });
    }

    // Validate status is provided and valid
    if (!status) {
      return res.status(400).json({
        success: false,
        message: 'Status is required'
      });
    }

    // Update the template and return the updated record
    const [result] = await pool.query(
      'UPDATE templates SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [status, id]
    );

    // Check if template was found and updated
    if (result.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        message: 'Template not found'
      });
    }

    res.json({
      success: true,
      message: 'Template status updated successfully',
    });

  } catch (error) {
    console.error('Error updating template status:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Remove Template
app.delete('/api/remove_template/:templateId', authenticateToken, async (req, res) => {
  try {
    const { templateId } = req.params;
            
    // Soft delete - Update status to 'inactive'
    await pool.execute(
      'DELETE FROM templates WHERE status = ? AND id = ?',
      ['draft', templateId]
    );
        
    res.json({ message: 'Template removed successfully' });
  } catch (error) {
    console.error('Error removing template:', error);
    res.status(500).json({ error: 'Failed to remove template' });
  }
});

// ==================== DEPARTMENTS ROUTES ====================

// Route Get Departments
app.get('/api/departments/:orgId', authenticateToken, async (req, res) => {
  try {
    const { orgId } = req.params;
    const [rows] = await pool.query(
      'SELECT * FROM departments WHERE organization_id = ? ORDER BY name',
      [orgId]
    );
    res.json(rows);
  } catch (error) {
    console.error('Error fetching departments:', error);
    res.status(500).json({ error: 'Failed to fetch departments' });
  }
});

// Add new department
app.post('/api/add_department/:orgId', authenticateToken, async (req, res) => {
  try {
    const { name, manager } = req.body;
    const { orgId } = req.params;
    const status = 'active';

    // Check if department already exists
    const [existing] = await pool.query(
      'SELECT id FROM departments WHERE organization_id = ? AND name = ?',
      [orgId, name]
    );
    
    if (existing.length > 0) {
      return res.status(400).json({ error: 'Department already exists' });
    }

    // Insert new department
    await pool.query(
      'INSERT INTO departments (organization_id, name, manager, status) VALUES (?, ?, ?, ?)',
      [orgId, name, manager, status]
    );
    
    // Return success without the created object (since we'll refetch)
    res.status(201).json({ success: true });
  } catch (error) {
    console.error('Error adding department:', error);
    res.status(500).json({ error: 'Failed to add department' });
  }
});

// Edit department
app.put('/api/edit_department/:deptId', authenticateToken, async (req, res) => {
  try {
    const { name, manager, status, orgId } = req.body;
    const { deptId } = req.params;

    // Validate input
    if (!name) {
      return res.status(400).json({ error: 'Name are required' });
    }

    // Update existing department
    await pool.query(
      'UPDATE departments SET name = ?, manager = ?, status = ? WHERE id = ? AND organization_id = ?',
      [name, manager, status, deptId, orgId]
    );

    // Return success
    res.status(200).json({ success: true });
  } catch (error) {
    console.error('Error updating department:', error);
    res.status(500).json({ error: 'Failed to update department' });
  }
});

// ==================== TEMPLATE CATEGORIES ROUTES ====================

// Get all template categories for an organization
app.get('/api/template_categories/:orgId', authenticateToken, async (req, res) => {
  try {
    const organizationId = req.params.orgId;
    
    const query = `
      SELECT category_id, organization_id, category_name, category_prefix, folder_path, parent_category_id
      FROM template_categories
      WHERE organization_id = ?
      ORDER BY category_name
    `;
    
    const [categories] = await pool.execute(query, [organizationId]);
    
    // Calculate folder paths based on parent-child relationships
    categories.forEach(category => {
      if (!category.folder_path) {
        category.folder_path = buildFolderPath(category, categories);
      }
    });
    
    res.json(categories);
  } catch (error) {
    console.error('Error fetching template categories:', error);
    res.status(500).json({ error: 'Failed to fetch template categories' });
  }
});

// Create a new template category
app.post('/api/add_category/:orgId', authenticateToken, async (req, res) => {
  try {
    const { category_name, category_prefix, parent_category_id } = req.body;
    const organization_id = parseInt(req.params.orgId);
    
    if (!category_name) {
      return res.status(400).json({ error: 'Category name is required' });
    }
    
    // Start transaction
    const connection = await pool.getConnection();
    await connection.beginTransaction();
    
    try {
      // Insert new category
      const insertQuery = `
        INSERT INTO template_categories 
        (organization_id, category_name, category_prefix, parent_category_id, folder_path)
        VALUES (?, ?, ?, ?, '')
      `;
      
      const [result] = await connection.execute(insertQuery, [
        organization_id, 
        category_name, 
        category_prefix, 
        parent_category_id || null
      ]);
      
      const category_id = result.insertId;
      
      // Calculate and update folder path
      const folder_path = await calculateFolderPath(category_id, parent_category_id, connection);
      
      const updatePathQuery = `
        UPDATE template_categories
        SET folder_path = ?
        WHERE category_id = ?
      `;
      
      await connection.execute(updatePathQuery, [folder_path, category_id]);
      
      // Commit transaction
      await connection.commit();
      connection.release();
      
      res.status(201).json({
        category_id,
        organization_id,
        category_name,
        category_prefix,
        parent_category_id: parent_category_id || null,
        folder_path
      });
    } catch (error) {
      // Rollback transaction on error
      await connection.rollback();
      connection.release();
      throw error;
    }
  } catch (error) {
    console.error('Error creating template category:', error);
    res.status(500).json({ error: 'Failed to create template category' });
  }
});

// Update a template category
app.put('/api/update_category/:orgId', authenticateToken, async (req, res) => {
  try {
    const { categoryId, category_name, category_prefix, parent_category_id } = req.body;
    const organization_id = req.params.orgId;
    
    if (!category_name) {
      return res.status(400).json({ error: 'Category name is required' });
    }
    
    // Check if category exists and belongs to the organization
    const checkQuery = `
      SELECT category_id FROM template_categories 
      WHERE category_id = ? AND organization_id = ?
    `;
    
    const [existingCategories] = await pool.execute(checkQuery, [categoryId, organization_id]);
    
    if (existingCategories.length === 0) {
      return res.status(404).json({ error: 'Category not found' });
    }
    
    // Prevent circular reference - a category cannot be its own parent
    if (parent_category_id && parent_category_id.toString() === categoryId.toString()) {
      return res.status(400).json({ error: 'A category cannot be its own parent' });
    }
    
    // Check for circular references in the hierarchy
    if (parent_category_id) {
      const isCircular = await checkCircularReference(categoryId, parent_category_id);
      if (isCircular) {
        return res.status(400).json({ error: 'Circular reference detected in category hierarchy' });
      }
    }
    
    // Start transaction
    const connection = await pool.getConnection();
    await connection.beginTransaction();
    
    try {
      // Update the category
      const updateQuery = `
        UPDATE template_categories
        SET category_name = ?, category_prefix = ?, parent_category_id = ?
        WHERE category_id = ? AND organization_id = ?
      `;
      
      await connection.execute(updateQuery, [
        category_name,
        category_prefix,
        parent_category_id || null,
        categoryId,
        organization_id
      ]);
      
      // Calculate and update folder path
      const folder_path = await calculateFolderPath(categoryId, parent_category_id, connection);
      
      const updatePathQuery = `
        UPDATE template_categories
        SET folder_path = ?
        WHERE category_id = ?
      `;
      
      await connection.execute(updatePathQuery, [folder_path, categoryId]);
      
      // Update paths of all child categories
      await updateChildrenPaths(categoryId, connection);
      
      // Commit transaction
      await connection.commit();
      connection.release();
      
      res.json({
        category_id: parseInt(categoryId),
        organization_id,
        category_name,
        category_prefix,
        parent_category_id: parent_category_id || null,
        folder_path
      });
    } catch (error) {
      // Rollback transaction on error
      await connection.rollback();
      connection.release();
      throw error;
    }
  } catch (error) {
    console.error('Error updating template category:', error);
    res.status(500).json({ error: 'Failed to update template category' });
  }
});

// Delete a template category
app.delete('/api/delete_category', authenticateToken, async (req, res) => {
  try {
    const { categoryId, organization_id } = req.body;
     console.log( organization_id, categoryId);

    // Check if category exists and belongs to the organization
    const checkQuery = `
      SELECT category_id FROM template_categories 
      WHERE category_id = ? AND organization_id = ?
    `;
    
    const [existingCategories] = await pool.execute(checkQuery, [categoryId, organization_id]);
    
    if (existingCategories.length === 0) {
      return res.status(404).json({ error: 'Category not found' });
    }
    
    // Check if category has templates
    const templateCheckQuery = `
      SELECT id FROM templates 
      WHERE category_id = ? AND organization_id = ?
      LIMIT 1
    `;
    
    const [existingTemplates] = await pool.execute(templateCheckQuery, [categoryId, organization_id]);
    
    if (existingTemplates.length > 0) {
      return res.status(400).json({ 
        error: 'Cannot delete category that contains templates. Move or delete the templates first.' 
      });
    }
    
    // Check if category has subcategories
    const subcategoryCheckQuery = `
      SELECT category_id FROM template_categories 
      WHERE parent_category_id = ?
      LIMIT 1
    `;
    
    const [existingSubcategories] = await pool.execute(subcategoryCheckQuery, [categoryId]);
    
    if (existingSubcategories.length > 0) {
      return res.status(400).json({ 
        error: 'Cannot delete category that has subcategories. Delete or move subcategories first.' 
      });
    }
    
    // Delete the category
    const deleteQuery = `
      DELETE FROM template_categories
      WHERE category_id = ? AND organization_id = ?
    `;
    
    await pool.execute(deleteQuery, [categoryId, organization_id]);
    
    res.json({ message: 'Category deleted successfully' });
  } catch (error) {
    console.error('Error deleting template category:', error);
    res.status(500).json({ error: 'Failed to delete template category' });
  }
});

// Invite new team member
app.post('/api/invite_org_member/:orgId', authenticateToken, async (req, res) => {
  try {
    const { email, role, department, message } = req.body;
    console.log(req.body);
    // Validation
    if (!email) {
      return res.status(400).json({ error: 'All fields are required' });
    }
    
    // Check if user already exists
    const [existingUsers] = await pool.execute(
      'SELECT id FROM invited_users WHERE email = ?',
      [email]
    );
    
    if (existingUsers.length > 0) {
      return res.status(409).json({ error: 'User with this email already exists' });
    }
    
    const { orgId } = req.params;
    const status = 'invited';

    const userId = await dbOps.inviteUser(orgId, email, role, department, message, status);
        
    // Get organization name
    const [orgs] = await pool.execute(
      'SELECT name FROM organizations WHERE id = ?',
      [orgId]
    );
    
    if (orgs.length === 0) {
      return res.status(404).json({ error: 'Organization not found' });
    }
    
    const orgName = orgs[0].name;
    
    // Generate invitation token with encrypted data
    const invitationToken = generateInvitationToken({
      email,
      role,
      department,
      orgId
    });
    
    // Create invitation link
    const invitationLink = `${process.env.CLIENT_URL || 'http://localhost:3000'}/join/${invitationToken}`;
    
    // Send email invitation
    await transporter.sendMail({
      from: process.env.FROM_EMAIL || 'noreply@example.com',
      to: email,
      subject: `Invitation to join ${orgName}`,
      html: `
        <h1>You've been invited to join ${orgName}</h1>
        <p>${message || 'Please join our organization by clicking the link below:'}</p>
        <p><a href="${invitationLink}">Click here to accept the invitation</a></p>
        <p>This invitation link will expire in 7 days.</p>
      `
    });
    
    res.status(201).json({ 
      id: userId,
      link: invitationLink,
      message: 'Team member invited successfully' 
    });
  } catch (error) {
    console.error('Error inviting team member:', error);
    res.status(500).json({ error: 'Failed to add team member' });
  }
});

// Remove Invited User
app.delete('/api/cancel_invite/:userId', authenticateToken, async (req, res) => {
  try {
    const { userId } = req.params;
            
    // Soft delete - Update status to 'inactive'
    await pool.execute(
      'DELETE FROM invited_users WHERE status = ? AND id = ?',
      ['invited', userId]
    );
        
    res.json({ message: 'Invited user removed successfully' });
  } catch (error) {
    console.error('Error removing invited user:', error);
    res.status(500).json({ error: 'Failed to remove team member' });
  }
});

// Approve Invited User
app.post('/api/approve_invite/:userId', authenticateToken, async (req, res) => {
  try {
    const { userId } = req.params;
    
    // 2. Fix the query to get a single row and destructure properly
    const [rows] = await pool.execute(
      'SELECT * FROM invited_users WHERE status = ? AND id = ?',
      ['pending', userId]
    );

    // 3. Check if user exists
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Invited user not found or already approved' });
    }

    const userData = rows[0];

       // 4. Fix variable naming conflict (userId is already declared)
    const template_approver = 'no';
    const newUserId = await dbOps.registerUser(
      userData.organization_id, 
      userData.email, 
      userData.password_hash, 
      userData.first_name, 
      userData.last_name, 
      userData.role, 
      userData.department, 
      template_approver
    );

    // 5. Delete the invitation after successful registration
    await pool.execute(
      'DELETE FROM invited_users WHERE id = ?',
      [userId]
    );
        
    res.json({ 
      message: 'Invited user approved successfully',
      userId: newUserId 
    });
  } catch (error) {
    console.error('Error approving invited user:', error);
    res.status(500).json({ error: 'Failed to approve team member' });
  }
});

// Reject Invited User
app.delete('/api/reject_invite/:userId', authenticateToken, async (req, res) => {
  try {
    const { userId } = req.params;
            
    // Soft delete - Update status to 'inactive'
    await pool.execute(
      'DELETE FROM invited_users WHERE status = ? AND id = ?',
      ['pending', userId]
    );
        
    res.json({ message: 'Invited user removed successfully' });
  } catch (error) {
    console.error('Error removing invited user:', error);
    res.status(500).json({ error: 'Failed to remove team member' });
  }
});

// Add new team member
app.post('/api/add_org_member/:orgId', authenticateToken, async (req, res) => {
  try {
    const { email, password, firstName, lastName, role, department, template_approver } = req.body;
    console.log(req.body);
    // Validation
    if (!firstName || !lastName || !email || !password) {
      return res.status(400).json({ error: 'All fields are required' });
    }
    
    // Check if user already exists
    const [existingUsers] = await pool.execute(
      'SELECT id FROM users WHERE email = ?',

      [email]
    );
    
    if (existingUsers.length > 0) {
      return res.status(409).json({ error: 'User with this email already exists' });
    }
    
    const { orgId } = req.params;

    const userId = await dbOps.registerUser(orgId, email, password, firstName, lastName, role, department, template_approver);
        
    res.status(201).json({ 
      id: userId,
      message: 'Team member added successfully' 
    });
  } catch (error) {
    console.error('Error adding team member:', error);
    res.status(500).json({ error: 'Failed to add team member' });
  }
});

// Edit team member
app.put('/api/edit_org_member/:userId', authenticateToken, async (req, res) => {
  try {
    const { userId } = req.params;
    const { firstName, lastName, email, role, department, template_approver, status } = req.body;
    
    // Validation
    if (!firstName || !lastName || !email || !status) {
      return res.status(400).json({ error: 'Required fields missing' });
    }
        
    // Update user profile
    await dbOps.updateUserProfile(userId, {
      firstName,
      lastName,
      email,
      department,
      template_approver,
      status
    });
          
      await dbOps.changeUserRole(userId, role);
    
    res.json({ message: 'Team member updated successfully' });
  } catch (error) {
    console.error('Error updating team member:', error);
    res.status(500).json({ error: 'Failed to update team member' });
  }
});

// Remove team member
app.delete('/api/del_org_member/:userId', authenticateToken, async (req, res) => {
  try {
    const { userId } = req.params;
    
    // Don't allow self-deletion
    if (userId === req.user.id) {
      return res.status(400).json({ error: 'Cannot remove yourself' });
    }
        
    // Soft delete - Update status to 'inactive'
    await pool.execute(
      'UPDATE users SET status = ? WHERE id = ?',
      ['inactive', userId]
    );
        
    res.json({ message: 'Team member removed successfully' });
  } catch (error) {
    console.error('Error removing team member:', error);
    res.status(500).json({ error: 'Failed to remove team member' });
  }
});

// Change team member password (admin only)
app.put('/team/:userId/password', authenticateToken, async (req, res) => {
  try {
    const { userId } = req.params;
    const { password } = req.body;
    
    if (!password || password.length < 8) {
      return res.status(400).json({ error: 'Valid password required (min 8 characters)' });
    }
    
    // Check if user exists and belongs to same organization
    const [users] = await pool.execute(
      'SELECT u1.organization_id FROM users u1 JOIN users u2 ON u1.organization_id = u2.organization_id WHERE u1.id = ? AND u2.id = ?',
      [req.user.id, userId]
    );
    
    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found or not in your organization' });
    }
    
    // Update password
    const passwordHash = await bcrypt.hash(password, 10);
    await pool.execute(
      'UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [passwordHash, userId]
    );
    
    // Add audit record (don't include the actual password in audit)
    await dbOps.addAuditRecord(
      users[0].organization_id,
      req.user.id,
      'password_reset',
      null,
      `Password reset for user ${userId}`,
      req.ip
    );
    
    res.json({ message: 'Password updated successfully' });
  } catch (error) {
    console.error('Error updating password:', error);
    res.status(500).json({ error: 'Failed to update password' });
  }
});

// Create a new document
app.post('/api/create-document', authenticateToken, async (req, res) => {
  const {
    title,
    template_id,
    content,
    tasks,
    participants
  } = req.body;
      console.log(content);

  const userId = req.user.userId;

  try {
    // Start transaction
    const connection = await pool.getConnection();
    await connection.beginTransaction();

    try {
      // 1. Get user's organization
      const [orgResults] = await connection.execute(
        'SELECT organization_id FROM users WHERE id = ?',
        [userId]
      );
      
      if (orgResults.length === 0) {
        throw new Error('User not found');
      }
      
      const orgId = orgResults[0].organization_id;

      // 2. Create the document
      const docId = uuidv4();
      await connection.execute(
        `INSERT INTO documents 
        (document_id, organization_id, title, template_id, created_by, status, content, elements) 
        VALUES (?, ?, ?, ?, ?, 'draft', ?, ?)`,
        [docId, orgId, title, template_id, userId, JSON.stringify(content || {}), JSON.stringify({"comments":[],"suggestedEdits":[]})]
      );

      // 3. Handle permissions - CRITICAL FIX HERE
      // First remove any duplicate creator entries from participants
      const filteredParticipants = participants.filter(p => p.user_id !== userId);
      
      // Then create permissions in one batch
      const permissionRecords = [
        [docId, userId, 'author', userId, 'active'], // Creator permission
        ...filteredParticipants.map(p => [
          docId, p.user_id, p.role, userId, 'active'
        ])
      ];

      await connection.query(
        `INSERT INTO documentpermissions 
        (document_id, user_id, permission_type, assigned_by, status) 
        VALUES ?`,
        [permissionRecords]
      );

      // 4. Create tasks if any
      if (tasks && tasks.length > 0) {
        for (const task of tasks) {
          const [taskResult] = await connection.execute(
            `INSERT INTO tasks 
            (organization_id, document_id, title, description, created_by, due_date, status) 
            VALUES (?, ?, ?, ?, ?, ?, 'not_started')`,
            [orgId, docId, task.title, task.description, task.created_by, task.due_date]
          );
          const taskId = taskResult.insertId;

          // Assign task to creator by default (can be reassigned later)
          await connection.execute(
            `INSERT INTO taskassignments 
            (task_id, assigned_to, assigned_by, status) 
            VALUES (?, ?, ?, 'pending')`,
            [taskId, userId, userId]
          );
        }
      }

      // Commit transaction
      await connection.commit();
      connection.release();

      res.status(201).json({ 
        success: true,
        document_id: docId,
        message: 'Document created successfully'
      });

    } catch (error) {
      // Rollback transaction on error
      await connection.rollback();
      connection.release();
      throw error;
    }

  } catch (error) {
    console.error('Error creating document:', error);
    res.status(500).json({ 
      success: false,
      message: error.message || 'Failed to create document'
    });
  }
});

// Update document status
app.put('/api/update-document-status/:documentId', authenticateToken, async (req, res) => {
  const { documentId } = req.params;
  const { status } = req.body;
  const userId = req.user.userId;
  
  try {
    // Start transaction
    const connection = await pool.getConnection();
    await connection.beginTransaction();
    
    try {
      // 1. Verify user has permission to update this document
      const [permissionResults] = await connection.execute(
        `SELECT permission_type FROM documentpermissions 
         WHERE document_id = ? AND user_id = ? AND status = 'active'`,
        [documentId, userId]
      );
      
      if (permissionResults.length === 0) {
        throw new Error('You do not have permission to update this document');
      }
      
      const permissionType = permissionResults[0].permission_type;
      
      // 2. Validate status transition based on permission type
      const validTransitions = {
        'author': [ 'in_review', 'for_approval', 'published'],
      };
      
      if (!validTransitions[permissionType]?.includes(status)) {
        throw new Error(`User with ${permissionType} role cannot set status to ${status}`);
      }
      
      // 3. Update document status
      await connection.execute(
        `UPDATE documents SET status = ?, updated_at = NOW()
         WHERE document_id = ?`,
        [status, documentId]
      );
            
      // Commit transaction
      await connection.commit();
      connection.release();
      
      res.status(200).json({
        success: true,
        message: `Document status updated to ${status} successfully`
      });
    } catch (error) {
      // Rollback transaction on error
      await connection.rollback();
      connection.release();
      throw error;
    }
  } catch (error) {
    console.error('Error updating document status:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to update document status'
    });
  }
});

app.get('/api/documents/:id', async (req, res) => {
  try {
    const docId = req.params.id;
    const document = await dbOps.getDocumentById(docId);
    
    if (!document) {
      return res.status(404).json({ error: 'Document not found' });
    }
    
    res.json(document);
  } catch (error) {
    console.error('Document fetch error:', error);
    res.status(500).json({ error: 'Failed to fetch document' });
  }
});


// Socket.io connection
io.on("connection", (socket) => {
  console.log(`New socket connection: 
    - Socket ID: ${socket.id}
    - Connection Timestamp: ${new Date().toISOString()}`);

// Update the existing socket handlers
socket.on("joinDocument", async ({ docId, userId, userName }) => {
  socket.join(docId);
  console.log(`User joined document: 
    - Document ID: ${docId}
    - User ID: ${userId}
    - Username: ${userName}
    - Timestamp: ${new Date().toISOString()}`);
  
  try {
    // Fetch document content from database
    const [documents] = await pool.execute(
      'SELECT content, elements, structured_data FROM documents WHERE document_id = ?', 
      [docId]
    );
    
    if (documents.length > 0) {
      const documentData = documents[0];
      const content = JSON.parse(documentData.content || '{}');
      const elements = JSON.parse(documentData.elements || '{}');
      const structuredData = JSON.parse(documentData.structured_data || '{"pages": [{"id": "page1", "blocks": []}]}');
      
      // Send both legacy content and structured data
      socket.emit("loadDocument", { 
        content, 
        blocks: structuredData.pages[0]?.blocks || [],
        document: structuredData
      });
      
      console.log(structuredData.pages[0]?.blocks);
      socket.emit("loadDocElements", { 
        comments: elements.comments || [], 
        suggestedEdits: elements.suggestedEdits || [] 
      });
    }
  } catch (error) {
    console.error('Error fetching document:', error);
  }
});

// Handle template editor join
socket.on("joinTemplateEditor", ({ userId, userName }) => {
  socket.join("template-editor");
  console.log(`User joined template editor: 
    - User ID: ${userId}
    - Username: ${userName}
    - Timestamp: ${new Date().toISOString()}`);
});

// Handle joining template review room
socket.on("joinTemplateReview", ({ templateId, userId, userName }) => {
  const room = `template-review-${templateId}`;
  socket.join(room);
  console.log(`User joined template review: 
    - Template ID: ${templateId}
    - User ID: ${userId}
    - Username: ${userName}
    - Timestamp: ${new Date().toISOString()}`);
});

// Handle template comment events
socket.on("addTemplateComment", ({ templateId, comment }) => {
  const room = `template-review-${templateId}`;
  socket.to(room).emit("receiveTemplateComment", { comment });
  console.log(`Template comment added: 
    - Template ID: ${templateId}
    - Comment ID: ${comment.id}
    - Author: ${comment.user}
    - Timestamp: ${new Date().toISOString()}`);
});

// Handle template suggestion events
socket.on("addTemplateSuggestion", ({ templateId, suggestion }) => {
  const room = `template-review-${templateId}`;
  socket.to(room).emit("receiveTemplateSuggestion", { suggestion });
  console.log(`Template suggestion added: 
    - Template ID: ${templateId}
    - Suggestion ID: ${suggestion.id}
    - Author: ${suggestion.user}
    - Timestamp: ${new Date().toISOString()}`);
});

// Handle template comment deletion
socket.on("removeTemplateComment", ({ templateId, commentId }) => {
  const room = `template-review-${templateId}`;
  socket.to(room).emit("templateCommentRemoved", { commentId });
  console.log(`Template comment removed: 
    - Template ID: ${templateId}
    - Comment ID: ${commentId}
    - Timestamp: ${new Date().toISOString()}`);
});

// Handle template suggestion deletion
socket.on("removeTemplateSuggestion", ({ templateId, suggestionId }) => {
  const room = `template-review-${templateId}`;
  socket.to(room).emit("templateSuggestionRemoved", { suggestionId });
  console.log(`Template suggestion removed: 
    - Template ID: ${templateId}
    - Suggestion ID: ${suggestionId}
    - Timestamp: ${new Date().toISOString()}`);
});

// Handle template comment replies
socket.on("addTemplateCommentReply", ({ templateId, commentId, reply }) => {
  const room = `template-review-${templateId}`;
  socket.to(room).emit("receiveTemplateCommentReply", { commentId, reply });
  console.log(`Template comment reply added: 
    - Template ID: ${templateId}
    - Comment ID: ${commentId}
    - Reply ID: ${reply.id}
    - Author: ${reply.user}
    - Timestamp: ${new Date().toISOString()}`);
});

// Handle template suggestion replies
socket.on("addTemplateSuggestionReply", ({ templateId, suggestionId, reply }) => {
  const room = `template-review-${templateId}`;
  socket.to(room).emit("receiveTemplateSuggestionReply", { suggestionId, reply });
  console.log(`Template suggestion reply added: 
    - Template ID: ${templateId}
    - Suggestion ID: ${suggestionId}
    - Reply ID: ${reply.id}
    - Author: ${reply.user}
    - Timestamp: ${new Date().toISOString()}`);
});

// Enhanced template content changes with better error handling and logging
socket.on('templateContentChange', async (data) => {
  try {
    const { templateId, content, userId, userName, userEmail, timestamp } = data;
    const roomId = `template:${templateId}`;
    
    console.log(`📝 Template content change received:`, {
      templateId,
      userId,
      userName,
      contentLength: content ? content.length : 0,
      timestamp: new Date().toISOString()
    });
    
    // Save to database if needed (content is usually saved via API endpoint)
    // This is kept as a backup for direct socket saves
    if (content && process.env.DIRECT_SOCKET_SAVE === 'true') {
      try {
        // Get existing data first
        const [currentTemplate] = await pool.execute(
          'SELECT comments FROM templates WHERE id = ?',
          [templateId]
        );
        
        let existingComments = [];
        let existingSuggestions = [];
        
        if (currentTemplate.length > 0 && currentTemplate[0].comments) {
          try {
            const commentsData = JSON.parse(currentTemplate[0].comments);
            existingComments = commentsData.comments || [];
            existingSuggestions = commentsData.suggestions || [];
          } catch (e) {
            console.warn('Could not parse existing comments in socket handler:', e.message);
          }
        }
        
        const updatedCommentsData = {
          content: content,
          comments: existingComments,
          suggestions: existingSuggestions,
          lastModified: new Date().toISOString(),
          lastModifiedBy: userId
        };
        
        await pool.execute(
          'UPDATE templates SET content = ?, comments = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [content, JSON.stringify(updatedCommentsData), templateId]
        );
        console.log(`💾 Template content saved via socket: ${templateId}`);
      } catch (dbError) {
        console.error('❌ Database update error in socket handler:', dbError);
      }
    }
    
    // Broadcast to all clients except sender
    socket.to(roomId).emit('templateContentUpdate', {
      templateId,
      content,
      userId,
      userName,
      userEmail,
      timestamp: Date.now()
    });
    
    console.log(`📡 Broadcasted template update to room: ${roomId}`);
  } catch (error) {
    console.error('❌ Error handling template content change:', error);
    socket.emit('templateError', { error: 'Failed to process content change' });
  }
});

// Handle user presence updates
socket.on('templateUserPresence', (data) => {
  try {
    const { templateId, userId, userName, userEmail, action } = data;
    const roomId = `template:${templateId}`;
    
    console.log(`👥 User presence update:`, {
      templateId,
      userId,
      userName,
      action,
      timestamp: new Date().toISOString()
    });
    
    // Broadcast presence to others in room
    socket.to(roomId).emit('userPresence', {
      templateId,
      userId,
      userName,
      userEmail,
      action,
      timestamp: Date.now()
    });
  } catch (error) {
    console.error('❌ Error handling user presence:', error);
  }
});

socket.on("textChange", async ({ docId, content, blocks, document }) => {
  try {
    const pages = document?.pages || [{ id: 'page1', blocks: blocks || [] }];
    
    const structuredData = {
      pages,
      updatedAt: new Date().toISOString()
    };

    // Update both content and structured data
    await pool.execute(
      'UPDATE documents SET content = ?, structured_data = ? WHERE document_id = ?', 
      [JSON.stringify(content), JSON.stringify(structuredData), docId]
    );

    // Emit the changes to all clients in the document room
    io.to(docId).emit("updateDocument", {
      content,
      blocks: blocks || [],
      document: structuredData
    });

    console.log(`Document content changed:
      - Document ID: ${docId}
      - Content Length: ${JSON.stringify(content).length} characters
      - Blocks Count: ${blocks ? blocks.length : 0}
      - Pages Count: ${pages.length}
      - Timestamp: ${new Date().toISOString()}`);
  } catch (error) {
    console.error('Error updating document content:', error);
  }
});

  socket.on("addDocElements", async (data) => {
    try {
      const { docId, comment, suggestededit } = data;

      // Handle template editor case (no database storage, just real-time sync)
      if (docId === "template-editor") {
        // Emit to all clients in the template editor room
        if (comment) {
          io.to(docId).emit("receiveDocElements", { comment });
          console.log(`New template comment added: 
            - Comment ID: ${comment.id}
            - Author: ${comment.author || comment.user}
            - Timestamp: ${new Date().toISOString()}`);
        }

        if (suggestededit) {
          io.to(docId).emit("receiveDocElements", { suggestededit });
          console.log(`New template suggested edit added: 
            - Suggested Edit ID: ${suggestededit.id}
            - Author: ${suggestededit.author || suggestededit.user}
            - Timestamp: ${new Date().toISOString()}`);
        }
        return;
      }

      // Handle regular document case
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?', 
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements 
        ? JSON.parse(documents[0].elements) 
        : { comments: [], suggestedEdits: [] };

      // Add new element
      if (comment) {
        currentElements.comments = currentElements.comments || [];
        currentElements.comments.push(comment);
      }

      if (suggestededit) {
        currentElements.suggestedEdits = currentElements.suggestedEdits || [];
        currentElements.suggestedEdits.push(suggestededit);
      }

      // Update elements in database
      await pool.execute(
        'UPDATE documents SET elements = ? WHERE document_id = ?', 
        [JSON.stringify(currentElements), docId]
      );

      // Emit to all clients in the document
      if (comment) {
        io.to(docId).emit("receiveDocElements", { comment });
        console.log(`New comment added: 
          - Document ID: ${docId}
          - Comment ID: ${comment.id}
          - Author: ${comment.author || comment.user}
          - Timestamp: ${new Date().toISOString()}`);
      }

      if (suggestededit) {
        io.to(docId).emit("receiveDocElements", { suggestededit });
        console.log(`New suggested edit added: 
          - Document ID: ${docId}
          - Suggested Edit ID: ${suggestededit.id}
          - Author: ${suggestededit.author || suggestededit.user}
          - Timestamp: ${new Date().toISOString()}`);
      }
    } catch (error) {
      console.error('Error adding document elements:', error);
    }
  });

  socket.on("removeComment", async ({ docId, commentId }) => {
    try {
      // Handle template editor case (no database storage, just real-time sync)
      if (docId === "template-editor") {
        io.to(docId).emit("commentRemoved", { commentId });
        console.log(`Template comment removed: 
          - Comment ID: ${commentId}
          - Timestamp: ${new Date().toISOString()}`);
        return;
      }

      // Handle regular document case
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?', 
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements 
        ? JSON.parse(documents[0].elements) 
        : { comments: [], suggestedEdits: [] };

      // Remove comment
      const removedComments = currentElements.comments.filter(
        comment => comment.id === commentId
      );
      
      currentElements.comments = currentElements.comments.filter(
        comment => comment.id !== commentId
      );
      
      // Update elements in database
      await pool.execute(
        'UPDATE documents SET elements = ? WHERE document_id = ?', 
        [JSON.stringify(currentElements), docId]
      );
      
      io.to(docId).emit("commentRemoved", { commentId });
      
      console.log(`Comment removed: 
        - Document ID: ${docId}
        - Comment ID: ${commentId}
        - Removed Comment Details: ${JSON.stringify(removedComments[0])}
        - Timestamp: ${new Date().toISOString()}`);
    } catch (error) {
      console.error('Error removing comment:', error);
    }
  });

  socket.on("removeSuggestedEdit", async ({ docId, suggestededitId }) => {
    try {
      // Handle template editor case (no database storage, just real-time sync)
      if (docId === "template-editor") {
        io.to(docId).emit("suggestedEditRemoved", { suggestededitId });
        console.log(`Template suggested edit removed: 
          - Suggested Edit ID: ${suggestededitId}
          - Timestamp: ${new Date().toISOString()}`);
        return;
      }

      // Handle regular document case
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?', 
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements 
        ? JSON.parse(documents[0].elements) 
        : { comments: [], suggestedEdits: [] };

      const removedEdits = currentElements.suggestedEdits.filter(
        edit => edit.id === suggestededitId
      );
      
      currentElements.suggestedEdits = currentElements.suggestedEdits.filter(
        edit => edit.id !== suggestededitId
      );
      
      // Update elements in database
      await pool.execute(
        'UPDATE documents SET elements = ? WHERE document_id = ?', 
        [JSON.stringify(currentElements), docId]
      );

      io.to(docId).emit("suggestedEditRemoved", { suggestededitId });
      
      console.log(`Suggested edit removed: 
        - Document ID: ${docId}
        - Suggested Edit ID: ${suggestededitId}
        - Removed Edit Details: ${JSON.stringify(removedEdits[0])}
        - Timestamp: ${new Date().toISOString()}`);
    } catch (error) {
      console.error('Error removing Suggested edit:', error);
    }
  });

socket.on("batchDeleteElements", async ({ docId, deletions }) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    // 1. Fetch current document state
    const [documents] = await connection.execute(
      'SELECT elements FROM documents WHERE document_id = ?', 
      [docId]
    );

    let currentElements = documents[0]?.elements 
      ? JSON.parse(documents[0].elements)
      : { comments: [], suggestedEdits: [] };

    // 2. Process deletions
    const removalReport = {
      timestamp: new Date().toISOString(),
      docId,
      removedComments: [],
      removedEdits: []
    };

    deletions.forEach(({ type, id }) => {
      if (type === 'comment') {
        const comment = currentElements.comments.find(c => c.id === id);
        if (comment) {
          removalReport.removedComments.push({
            id,
            user: comment.user,
            text: comment.text,
            timestamp: comment.timestamp
          });
          currentElements.comments = currentElements.comments.filter(c => c.id !== id);
        }
      } else if (type === 'suggestededit') {
        const edit = currentElements.suggestedEdits.find(e => e.id === id);
        if (edit) {
          removalReport.removedEdits.push({
            id,
            user: edit.user,
            originalText: edit.selectedText,
            suggestedText: edit.text,
            timestamp: edit.timestamp
          });
          currentElements.suggestedEdits = currentElements.suggestedEdits.filter(e => e.id !== id);
        }
      }
    });

    // 3. Update database
    await connection.execute(
      'UPDATE documents SET elements = ? WHERE document_id = ?', 
      [JSON.stringify(currentElements), docId]
    );

    await connection.commit();

    // 4. Notify clients and log
    removalReport.removedComments.forEach(({ id }) => {
      io.to(docId).emit("commentRemoved", { commentId: id });
    });

    removalReport.removedEdits.forEach(({ id }) => {
      io.to(docId).emit("suggestedEditRemoved", { suggestededitId: id });
    });

    console.log(`Batch deletion processed:
      - Document: ${docId}
      - Total Removals: ${deletions.length}
      - Comments Removed: ${removalReport.removedComments.length}
      - Edits Removed: ${removalReport.removedEdits.length}
      - Details: ${JSON.stringify(removalReport, null, 2)}`);

  } catch (error) {
    await connection.rollback();
    console.error('Batch deletion failed:', {
      docId,
      error: error.message,
      stack: error.stack,
      timestamp: new Date().toISOString()
    });
  } finally {
    connection.release();
  }
});

  socket.on("updateCommentStatus", async ({ docId, commentId, status }) => {
    try {
      // Fetch current elements
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?', 
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements 
        ? JSON.parse(documents[0].elements) 
        : { comments: [], suggestedEdits: [] };

      const commentIndex = currentElements.comments.findIndex(
        (comment) => comment.id === commentId
      );

      if (commentIndex !== -1) {
        const oldStatus = currentElements.comments[commentIndex].status;
        currentElements.comments[commentIndex].status = status;

        // Update elements in database
        await pool.execute(
          'UPDATE documents SET elements = ? WHERE document_id = ?', 
          [JSON.stringify(currentElements), docId]
        );

        io.to(docId).emit("updateCommentStatus", { commentId, status });

        console.log(`Comment status updated: 
          - Document ID: ${docId}
          - Comment ID: ${commentId}
          - Old Status: ${oldStatus}
          - New Status: ${status}
          - Timestamp: ${new Date().toISOString()}`);
      }
    } catch (error) {
      console.error('Error updating comment status:', error);
    }
  });

  socket.on("updateCommentReplies", async ({ docId, commentId, reply }) => {
    try {
      // Handle template editor case (no database storage, just real-time sync)
      if (docId === "template-editor") {
        io.to(docId).emit("updateCommentReplies", { commentId, reply });
        console.log(`Template comment reply added: 
          - Comment ID: ${commentId}
          - Reply Author: ${reply.author || reply.user}
          - Timestamp: ${new Date().toISOString()}`);
        return;
      }

      // Handle regular document case
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?', 
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements 
        ? JSON.parse(documents[0].elements) 
        : { comments: [], suggestedEdits: [] };

      const commentIndex = currentElements.comments.findIndex(
        (comment) => comment.id === commentId
      );

      if (commentIndex !== -1) {
        if (!currentElements.comments[commentIndex].replies) {
          currentElements.comments[commentIndex].replies = [];
        }
        currentElements.comments[commentIndex].replies.push(reply);

        // Update elements in database
        await pool.execute(
          'UPDATE documents SET elements = ? WHERE document_id = ?', 
          [JSON.stringify(currentElements), docId]
        );

        io.to(docId).emit("updateCommentReplies", { commentId, reply });

        console.log(`Comment reply added: 
          - Document ID: ${docId}
          - Comment ID: ${commentId}
          - Reply Author: ${reply.author || reply.user}
          - Timestamp: ${new Date().toISOString()}`);
      }
    } catch (error) {
      console.error('Error updating comment replies:', error);
    }
  });

  socket.on("updateSuggestedEditStatus", async ({ docId, suggestededitId, status }) => {
    try {
      // Handle template editor case (no database storage, just real-time sync)
      if (docId === "template-editor") {
        io.to(docId).emit("updateSuggestedEditStatus", { suggestededitId, status });
        console.log(`Template suggested edit status updated: 
          - Suggested Edit ID: ${suggestededitId}
          - New Status: ${status}
          - Timestamp: ${new Date().toISOString()}`);
        return;
      }

      // Handle regular document case
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?', 
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements 
        ? JSON.parse(documents[0].elements) 
        : { comments: [], suggestedEdits: [] };

      const editIndex = currentElements.suggestedEdits.findIndex(
        (edit) => edit.id === suggestededitId
      );

      if (editIndex !== -1) {
        const oldStatus = currentElements.suggestedEdits[editIndex].status;
        currentElements.suggestedEdits[editIndex].status = status;

        // Update elements in database
        await pool.execute(
          'UPDATE documents SET elements = ? WHERE document_id = ?', 
          [JSON.stringify(currentElements), docId]
        );

        io.to(docId).emit("updateSuggestedEditStatus", { suggestededitId, status });

        console.log(`Suggested edit status updated: 
          - Document ID: ${docId}
          - Suggested Edit ID: ${suggestededitId}
          - Old Status: ${oldStatus}
          - New Status: ${status}
          - Timestamp: ${new Date().toISOString()}`);
      }
    } catch (error) {
      console.error('Error updating suggested edit status:', error);
    }
  });

  socket.on("updateSuggestedEditReplies", async ({ docId, suggestededitId, reply }) => {
    try {
      // Handle template editor case (no database storage, just real-time sync)
      if (docId === "template-editor") {
        io.to(docId).emit("updateSuggestedEditReplies", { suggestededitId, reply });
        console.log(`Template suggested edit reply added: 
          - Suggested Edit ID: ${suggestededitId}
          - Reply Author: ${reply.author || reply.user}
          - Timestamp: ${new Date().toISOString()}`);
        return;
      }

      // Handle regular document case
      const [documents] = await pool.execute(
        'SELECT elements FROM documents WHERE document_id = ?', 
        [docId]
      );

      let currentElements = documents[0] && documents[0].elements 
        ? JSON.parse(documents[0].elements) 
        : { comments: [], suggestedEdits: [] };

      const suggestededitIndex = currentElements.suggestedEdits.findIndex(
        (suggestededit) => suggestededit.id === suggestededitId
      );

      if (suggestededitIndex !== -1) {
        if (!currentElements.suggestedEdits[suggestededitIndex].replies) {
          currentElements.suggestedEdits[suggestededitIndex].replies = [];
        }
        currentElements.suggestedEdits[suggestededitIndex].replies.push(reply);

        // Update elements in database
        await pool.execute(
          'UPDATE documents SET elements = ? WHERE document_id = ?', 
          [JSON.stringify(currentElements), docId]
        );

        io.to(docId).emit("updateSuggestedEditReplies", { suggestededitId, reply });

        console.log(`Suggested edit reply added: 
          - Document ID: ${docId}
          - Suggested Edit ID: ${suggestededitId}
          - Reply Author: ${reply.author || reply.user}
          - Timestamp: ${new Date().toISOString()}`);
      }
    } catch (error) {
      console.error('Error updating suggested edit replies:', error);
    }
  });

  socket.on("cursorMove", ({ docId, userId, cursorPosition, userName }) => {
    socket.to(docId).emit("cursorUpdate", { userId, cursorPosition, userName });

    console.log(`Cursor moved: 
      - Document ID: ${docId}
      - User ID: ${userId}
      - Username: ${userName}
      - Cursor Position: ${cursorPosition}
      - Timestamp: ${new Date().toISOString()}`);
  });

  socket.on("disconnect", () => {
    console.log(`Socket disconnected: 
      - Socket ID: ${socket.id}
      - Disconnection Timestamp: ${new Date().toISOString()}`);
  });
});

// Start server
const PORT = process.env.PORT || 5000;
cleanupExpiredTokens();
server.listen(PORT, () =>
  console.log(`Server running on http://localhost:${PORT}`)
);