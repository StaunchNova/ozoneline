const express = require('express');
const cors = require('cors');
const env = require('./config/env');
const healthRoutes = require('./routes/health.routes');
const ratehawkRoutes = require('./routes/ratehawk.routes');
const adminRoutes = require('./routes/admin.routes');
const notFound = require('./middleware/not-found.middleware');
const errorHandler = require('./middleware/error-handler.middleware');

const app = express();
const corsOptions = {
  origin(origin, callback) {
    // Requests without an Origin header (such as PowerShell health checks) are allowed.
    if (!origin || env.frontendOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(null, false);
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  optionsSuccessStatus: 204,
};

app.disable('x-powered-by');
app.use(cors(corsOptions));
app.use(express.json({ limit: '100kb' }));

app.use('/api/health', healthRoutes);
app.use('/api/ratehawk', ratehawkRoutes);
app.use('/api/admin', adminRoutes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
